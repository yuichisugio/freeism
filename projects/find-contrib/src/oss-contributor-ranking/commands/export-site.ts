import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { languagePeople } from "../core/compare.ts";
import { languageBudgets } from "../core/formula.ts";
import type { OssScore, PersonScore } from "../core/score.ts";
import type { Language } from "../core/types.ts";
import type {
  Lists,
  OssEntry,
  Summary,
  TopEntry,
  UserResult,
  UserShard,
} from "../../../site/src/lib/data.ts";
import { shardOf } from "../../../site/src/lib/user-shard.ts";
import { replaceDirectory } from "../snapshot/files.ts";
import { readResultAndSnapshot, rootDirectory, type RankingResult } from "./calculate.ts";
import { checkForPublication } from "./check.ts";

// 以下の2つは、Cloudflare Workersの静的アセットの上限。
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 20_000;
/** ページなど、データのほかのファイルのために残す数。 */
const RESERVED_FILES = 500;

const TOP_COUNT = 100;
/** 分割番号は16進数3桁。 */
const SHARD_COUNT = 16 ** 3;

/** 点を、小数6桁に丸める。 */
const round = (points: number) => Math.round(points * 1e6) / 1e6;

// --------------------------------------------------
// OSS
// --------------------------------------------------

/** 点の多い順のOSSの、先頭をサイトの一覧にする。 */
const topOss = (oss: OssScore[]): OssEntry[] =>
  oss
    .slice(0, TOP_COUNT)
    .map(({ repository, points, directDependents }) => ({ repository, points: round(points), directDependents }));

/** OSSを引くキー。 */
const ossKey = ({ language, repository }: { language: Language; repository: string }) =>
  `${language} ${repository}`;

// --------------------------------------------------
// 個人の結果
// --------------------------------------------------

/** 1人の結果に、OSSごとの計算の根拠を付ける。 */
function userResult(person: PersonScore, oss: Map<string, OssScore>): UserResult {
  const contributions = person.contributions.map(({ share: _share, ...contribution }) => {
    const { activity, points } = oss.get(ossKey(contribution))!;
    return { ...contribution, points: round(contribution.points), activity, ossPoints: round(points) };
  });
  const byLanguage = Object.fromEntries(
    Object.entries(person.byLanguage).map(([language, { points, rank }]) => [
      language,
      { points: round(points), rank },
    ]),
  );

  return { ...person, points: round(person.points), byLanguage, contributions };
}

/**
 * 全員の結果を、分割番号ごとにまとめる。
 * いない人の検索が404にならないように、人のいない番号も空で作る。
 */
async function userShards(
  people: PersonScore[],
  oss: Map<string, OssScore>,
): Promise<Map<string, UserShard>> {
  const shards = new Map<string, [string, UserResult][]>(
    Array.from({ length: SHARD_COUNT }, (_, index) => [index.toString(16).padStart(3, "0"), []]),
  );
  for (const person of people) {
    const name = person.login.toLowerCase();
    shards.get(await shardOf(name))!.push([name, userResult(person, oss)]);
  }

  return new Map([...shards].map(([shard, users]) => [shard, Object.fromEntries(users)]));
}

// --------------------------------------------------
// 書き出し
// --------------------------------------------------

/** 順位の順の人の、先頭を順位表にする。 */
const topPeople = (entries: TopEntry[]): TopEntry[] =>
  entries.slice(0, TOP_COUNT).map((entry) => ({ ...entry, points: round(entry.points) }));

/** 書き出すファイルの、相対パスと中身を作る。 */
async function siteFiles(result: RankingResult, publishable: boolean): Promise<Map<string, string>> {
  const { id, formula, people, oss, excluded, merged, unmapped, unavailable, partial, automation } = result;
  const files = new Map<string, string>();
  /** 値をJSONにして、書き出すファイルに加える。 */
  const add = (path: string, value: unknown) => files.set(path, JSON.stringify(value));

  const overall = people.map(({ rank, login, points, contributions }) => ({
    rank,
    login,
    points,
    repository: contributions[0]!.repository,
  }));
  add("top/all.json", topPeople(overall));
  add("oss/all.json", topOss(oss.toSorted((a, b) => b.points - a.points)));
  const budgets = languageBudgets(formula);
  const languages = formula.languages.map(({ id: language, label }) => {
    const ranked = languagePeople(result, language);
    const targets = oss.filter((score) => score.language === language);
    add(
      `top/${language}.json`,
      topPeople(
        ranked.map(({ login, byLanguage, contributions }) => ({
          login,
          ...byLanguage[language]!,
          repository: contributions.find((contribution) => contribution.language === language)!.repository,
        })),
      ),
    );
    add(`oss/${language}.json`, topOss(targets));

    const budget = round(budgets.get(language)!);
    return { id: language, label, budget, ossCount: targets.length, peopleCount: ranked.length };
  });

  const totalPoints = oss.reduce((sum, { points }) => sum + points, 0);
  const summary: Summary = {
    id,
    publishable,
    formula,
    languages,
    peopleCount: people.length,
    ossCount: oss.length,
    unassignedRatio: result.unassigned / totalPoints,
    hiddenRatio: result.hidden / totalPoints,
  };
  add("summary.json", summary);
  const lists: Lists = { excluded, merged, unmapped, unavailable, partial, automation };
  add("lists.json", lists);
  const scores = new Map(oss.map((score) => [ossKey(score), score]));
  for (const [shard, users] of await userShards(people, scores)) add(`users/${shard}.json`, users);

  return files;
}

/**
 * 静的アセットの上限を超えていないかを確かめる。
 * @throws ファイルの大きさか数が、上限を超えるとき。
 */
function assertWithinLimits(files: Map<string, string>): void {
  for (const [path, content] of files) {
    const bytes = Buffer.byteLength(content);
    if (bytes > MAX_FILE_BYTES) throw new Error(`25MiBを超えるファイルがあります：${path}（${bytes}バイト）`);
  }
  if (files.size > MAX_FILES - RESERVED_FILES) {
    throw new Error(`ファイルが${MAX_FILES - RESERVED_FILES}件を超えます：${files.size}件`);
  }
}

/**
 * 計算の結果を、静的なサイトが読むJSONにして書き出す。
 * 前の書き出しのファイルが残らないように、フォルダごと入れ替える。
 * 上限を超える場合は、何も書かずに失敗する。
 * publishableは、summary.jsonにそのまま書く。
 * @see ../../../docs/specification/v0.2/main.ja.md Webサイト
 * @see ./export-site.test.ts
 */
export async function exportSite(
  result: RankingResult,
  directory: string,
  publishable: boolean,
): Promise<void> {
  const files = await siteFiles(result, publishable);
  assertWithinLimits(files);

  await replaceDirectory(directory, async (temporary) => {
    for (const [path, content] of files) {
      const target = join(temporary, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, content);
    }
  });
}

// --------------------------------------------------
// コマンド
// --------------------------------------------------

/**
 * results/rankings/の結果を、site/public/data/へ書き出す。
 * 公開前の確認に不合格でも手元で試せるように書き出し、配信できないことを知らせる。
 * @see ../cli.ts
 */
export async function exportSiteCommand(
  id: string,
  {
    resultsDirectory = join(rootDirectory, "results"),
    overridesPath,
    directory = join(rootDirectory, "../../site/public/data"),
  }: { resultsDirectory?: string; overridesPath?: string; directory?: string } = {},
): Promise<void> {
  const { result, snapshot } = await readResultAndSnapshot(resultsDirectory, id);
  const { failures } = await checkForPublication(snapshot, result, overridesPath);
  await exportSite(result, directory, failures.length === 0);
  console.log(directory);

  if (failures.length > 0) {
    console.error(["不合格：", ...failures, "このデータは配信できません"].join("\n"));
  }
}
