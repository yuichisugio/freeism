import { existsSync } from "node:fs";
import { join } from "node:path";

import { createAutomationFilter } from "../core/accounts.ts";
import { selectCandidates, type Candidate, type Exclusion } from "../core/candidates.ts";
import { languagePeople } from "../core/compare.ts";
import type { Formula } from "../core/formula.ts";
import { scoreContributions, type Scores } from "../core/score.ts";
import { selectTargets, type Merge } from "../core/targets.ts";
import type { Overrides, PackageRecord } from "../core/types.ts";
import {
  readJson,
  readJsonLines,
  replaceDirectory,
  writeGzip,
  writeJson,
  writeJsonLines,
} from "../snapshot/files.ts";
import { readSnapshot, type Snapshot } from "../snapshot/snapshot.ts";

/** 「スナップショット＋計算式の版」で識別する計算の結果。 */
export type RankingResult = Scores & {
  id: string;
  formula: Formula;
  overrides: Overrides;
  excluded: Exclusion[];
  unmapped: PackageRecord[];
  merged: Merge[];
  unavailable: Candidate[];
  partial: Candidate[];
};

// --------------------------------------------------
// 計算
// --------------------------------------------------

/**
 * 入力スナップショットから、順位と一覧を求める。
 * @throws {MissingActivityError} 対象の候補に貢献者データがないとき。
 * @see ../../../docs/specification/v0.2/main.ja.md 処理の流れ
 * @see ./calculate.test.ts
 */
export function calculate(
  snapshot: Snapshot,
  formula: Formula,
  overrides: Overrides,
  revision?: number,
): RankingResult {
  const { manifest, packages, activities, goUsage, accounts } = snapshot;
  const { candidates, excluded, unmapped } = selectCandidates(packages, goUsage, formula, overrides);
  const failedRepositories = new Set(manifest.failures.map(({ repository }) => repository));
  const { targets, merged, unavailable, partial } = selectTargets(
    candidates,
    activities,
    formula,
    overrides,
    failedRepositories,
  );
  const isAutomation = createAutomationFilter(accounts, overrides, formula);
  const scores = scoreContributions({ targets, activities, isAutomation, formula });

  const id = `${manifest.id}-${formula.version}${revision ? `-r${revision}` : ""}`;
  return { ...scores, id, formula, overrides, excluded, unmapped, merged, unavailable, partial };
}

/**
 * 言語ごとの対象の数を小さくした、試し実行用の計算式を作る。
 * 版の名前を変えて、公開用の結果と区別する。
 */
export function limitFormula(formula: Formula, limit: number): Formula {
  return {
    ...formula,
    version: `${formula.version}-limit${limit}`,
    selection: { ...formula.selection, maxPerLanguage: limit },
  };
}

/** 上書きの一覧を読み、リポジトリ名を照合できるように小文字にそろえる。 */
export async function readOverrides(path: string): Promise<Overrides> {
  const overrides = await readJson<Overrides>(path);
  const lower = <T extends { repository: string }>(entry: T) => ({
    ...entry,
    repository: entry.repository.toLowerCase(),
  });

  return {
    ...overrides,
    repositories: overrides.repositories.map(lower),
    excludeRepositories: overrides.excludeRepositories.map(lower),
    includeRepositories: overrides.includeRepositories.map(lower),
    merge: overrides.merge.map((entry) => ({ ...lower(entry), into: entry.into.toLowerCase() })),
    separate: overrides.separate.map(lower),
  };
}

// --------------------------------------------------
// 結果の保存
// --------------------------------------------------

/** result.jsonl.gzに、1件ずつの行として書く項目。 */
const listNames = [
  "oss",
  "people",
  "automation",
  "excluded",
  "unmapped",
  "merged",
  "unavailable",
  "partial",
] as const;

type ListName = (typeof listNames)[number];
type Summary = Omit<RankingResult, ListName>;
type ResultRow = { type: "summary"; value: Summary } | { type: ListName; value: unknown };

/** 結果を、種類を付けた行にする。 */
function* resultRows(result: RankingResult): Iterable<ResultRow> {
  const { id, formula, overrides, unassigned, hidden } = result;
  yield { type: "summary", value: { id, formula, overrides, unassigned, hidden } };
  for (const type of listNames) {
    for (const value of result[type]) yield { type, value };
  }
}

/** RFC 4180の形で、CSVの1行を作る。 */
function csvLine(values: (string | number)[]): string {
  const fields = values.map((value) => {
    const text = String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  });

  return `${fields.join(",")}\r\n`;
}

/** 点を、小数6桁の固定表記にする。 */
const formatPoints = (points: number) => points.toFixed(6);

/** 全体の順位のCSVを、1行ずつ作る。 */
function* overallCsv({ people }: RankingResult): Iterable<string> {
  yield csvLine(["rank", "login", "points"]);
  for (const { rank, login, points } of people) yield csvLine([rank, login, formatPoints(points)]);
}

/** 言語別の順位のCSVを、言語、順位、GitHub名の順に1行ずつ作る。 */
function* languageCsv(result: RankingResult): Iterable<string> {
  yield csvLine(["language", "rank", "login", "points"]);
  for (const { id } of result.formula.languages) {
    for (const { login, byLanguage } of languagePeople(result, id)) {
      const { rank, points } = byLanguage[id]!;
      yield csvLine([id, rank, login, formatPoints(points)]);
    }
  }
}

/** OSSの点のCSVを、1行ずつ作る。 */
function* ossCsv({ oss }: RankingResult): Iterable<string> {
  yield csvLine([
    "language",
    "repository",
    "topPackage",
    "directDependents",
    "dependentRepositories",
    "stars",
    "activity",
    "weight",
    "points",
    "unassigned",
    "hidden",
  ]);
  for (const score of oss) {
    yield csvLine([
      score.language,
      score.repository,
      score.topPackage,
      score.directDependents,
      score.dependentRepositories,
      score.stars,
      score.activity,
      score.weight,
      formatPoints(score.points),
      formatPoints(score.unassigned),
      formatPoints(score.hidden),
    ]);
  }
}

/**
 * 結果を、読み戻すためのファイルと公開用のファイルにして、新しいフォルダへ書く。
 * 途中で止まっても半端な結果が残らないように、隣の一時フォルダへ書いてから改名する。
 * すでにあるフォルダは置き換えない。
 * @see ../../../docs/specification/v0.2/main.ja.md 公開するデータ
 * @see ./calculate.test.ts
 */
export async function writeResult(directory: string, result: RankingResult): Promise<void> {
  if (existsSync(directory)) throw new Error(`すでにあります：${directory}`);

  const { id, formula, overrides, excluded, merged, unmapped, unavailable, partial, automation } = result;
  await replaceDirectory(directory, async (temporary) => {
    await writeJsonLines(join(temporary, "result.jsonl.gz"), resultRows(result));
    await writeGzip(join(temporary, "ranking-all.csv.gz"), overallCsv(result));
    await writeGzip(join(temporary, "ranking-by-language.csv.gz"), languageCsv(result));
    await writeGzip(join(temporary, "oss.csv.gz"), ossCsv(result));
    await writeJson(join(temporary, "lists.json"), {
      excluded,
      merged,
      unmapped,
      unavailable,
      partial,
      automation,
    });
    await writeJson(join(temporary, "manifest.json"), { id, formula, overrides });
  });
}

/**
 * writeResultで書いたフォルダから、結果を読み戻す。
 * @see ./calculate.test.ts
 */
export async function readResult(directory: string): Promise<RankingResult> {
  let summary: Summary | undefined;
  const lists = Object.fromEntries(listNames.map((name) => [name, []])) as unknown as Record<
    ListName,
    unknown[]
  >;
  for await (const row of readJsonLines<ResultRow>(join(directory, "result.jsonl.gz"))) {
    if (row.type === "summary") summary = row.value;
    else lists[row.type].push(row.value);
  }

  return { ...summary!, ...(lists as Pick<RankingResult, ListName>) };
}

/** results/の下の結果と、その計算の入力のスナップショットを読む。 */
export async function readResultAndSnapshot(
  resultsDirectory: string,
  id: string,
): Promise<{ result: RankingResult; snapshot: Snapshot }> {
  const result = await readResult(join(resultsDirectory, "rankings", id));
  // 結果の識別子は「スナップショット-版」か「スナップショット-版-改訂」の形。
  const snapshotId = result.id.slice(0, result.id.lastIndexOf(`-${result.formula.version}`));
  const snapshot = await readSnapshot(join(resultsDirectory, "snapshots", snapshotId));

  return { result, snapshot };
}

// --------------------------------------------------
// コマンド
// --------------------------------------------------

export const rootDirectory = join(import.meta.dirname, "..");

/** 指定した版の計算式と、上書きの一覧を読む。 */
export async function readConfig(version: string): Promise<{ formula: Formula; overrides: Overrides }> {
  const config = join(rootDirectory, "config");
  return {
    formula: await readJson<Formula>(join(config, "formulas", `${version}.json`)),
    overrides: await readOverrides(join(config, "overrides.json")),
  };
}

/**
 * 保存済みのスナップショットを計算して、results/rankings/へ書く。
 * @see ../cli.ts
 */
export async function calculateCommand(options: {
  snapshot: string;
  formula: string;
  revision?: number;
  limit?: number;
}): Promise<void> {
  const { formula: published, overrides } = await readConfig(options.formula);
  const formula = options.limit ? limitFormula(published, options.limit) : published;
  const snapshot = await readSnapshot(join(rootDirectory, "results/snapshots", options.snapshot));

  const result = calculate(snapshot, formula, overrides, options.revision);
  const directory = join(rootDirectory, "results/rankings", result.id);
  await writeResult(directory, result);
  console.log(directory);
}
