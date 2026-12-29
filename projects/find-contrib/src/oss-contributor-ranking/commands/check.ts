import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { selectCandidates, type Exclusion } from "../core/candidates.ts";
import { languagePeople, table } from "../core/compare.ts";
import { languageBudgets } from "../core/formula.ts";
import type { OssScore, PersonScore } from "../core/score.ts";
import { candidatesToFetch, type Merge } from "../core/targets.ts";
import type { Language, Overrides } from "../core/types.ts";
import type { Snapshot } from "../snapshot/snapshot.ts";
import {
  calculate,
  readOverrides,
  readResultAndSnapshot,
  rootDirectory,
  type RankingResult,
} from "./calculate.ts";

/** 不合格の理由と、目で確かめる一覧。 */
export type CheckReport = { failures: string[]; reviewMarkdown: string };

// 以下は、公開前の確認の決まり。
const REVIEW_EXCLUDED_COUNT = 50;
/** 利用リポジトリ数とスター数がともにこの値未満で残った対象を、目で確かめる。 */
const REVIEW_SMALL_BELOW = 100;
/** スター数がstarsFrom以上なのに総活動量がactivityBelow未満の対象は、集計元に活動が残っていないおそれがある。 */
const REVIEW_QUIET = { starsFrom: 1000, activityBelow: 200 };
const REVIEW_UNMAPPED_COUNT = 50;
const REVIEW_OVERALL_COUNT = 1000;
const REVIEW_LANGUAGE_COUNT = 100;
const MAX_UNAVAILABLE_RATIO = 0.01;
const BUDGET_TOLERANCE = 1e-6;

const EMAIL_PATTERN = /[\p{L}\p{N}._%+-]+@(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}/u;

// --------------------------------------------------
// 自動の判定
// --------------------------------------------------

/** 件数を絞った試しの結果を、公開させない。 */
function checkLimit({ formula }: RankingResult): string[] {
  return /-limit\d+$/.test(formula.version)
    ? ["件数を絞った試しの結果です。--limitを付けずに計算してください"]
    : [];
}

/** 言語ごとに、個人の点、未割当、非表示の合計が配分と一致するかを確かめる。対象のない言語の合計は0になる。 */
function checkBudgets({ formula, oss, people }: RankingResult): string[] {
  const budgets = languageBudgets(formula);

  return formula.languages.flatMap(({ id, label }) => {
    const targets = oss.filter(({ language }) => language === id);
    const total =
      people.reduce((sum, { byLanguage }) => sum + (byLanguage[id]?.points ?? 0), 0) +
      targets.reduce((sum, { unassigned, hidden }) => sum + unassigned + hidden, 0);
    const budget = budgets.get(id)!;

    return Math.abs(total - budget) <= BUDGET_TOLERANCE
      ? []
      : [`${label}の点の合計が配分と一致しません：合計${total.toFixed(6)}、配分${budget.toFixed(6)}`];
  });
}

/** 値に含まれるすべての文字列を、キーも含めて返す。 */
function* stringsIn(value: unknown): Iterable<string> {
  if (typeof value === "string") {
    yield value;
  } else if (Array.isArray(value) || value instanceof Map) {
    for (const item of value) yield* stringsIn(item);
  } else if (typeof value === "object" && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      yield key;
      yield* stringsIn(item);
    }
  }
}

/**
 * メールアドレスの形の文字列を、データの種類ごとに数える。
 * 見つけた値は、出力に含めない。
 */
function checkEmails(snapshot: Snapshot, result: RankingResult): string[] {
  return (
    [
      ["スナップショット", snapshot],
      ["結果", result],
    ] as const
  ).flatMap(([source, data]) =>
    Object.entries(data).flatMap(([kind, value]) => {
      let count = 0;
      for (const text of stringsIn(value)) if (EMAIL_PATTERN.test(text)) count++;

      return count === 0 ? [] : [`メールアドレスの形の文字列があります：${source}の${kind}に${count}件`];
    }),
  );
}

/** 言語ごとに、取得できなかったOSSが候補の1%以下かを確かめる。 */
function checkUnavailable(
  { formula, unavailable }: RankingResult,
  candidates: { language: Language }[],
): string[] {
  return formula.languages.flatMap(({ id, label }) => {
    const count = unavailable.filter(({ language }) => language === id).length;
    const total = candidates.filter(({ language }) => language === id).length;
    if (count === 0 || count / total <= MAX_UNAVAILABLE_RATIO) return [];

    const percent = ((count / total) * 100).toFixed(2);
    return [`${label}の取得できなかったOSSが1%を超えています：${total}件中${count}件（${percent}%）`];
  });
}

/**
 * 非表示の一覧を適用し忘れたスナップショットを、公開させない。
 * 忘れると、非表示にした人が次の回のデータに戻る。
 */
function checkHiddenList({ manifest }: Snapshot): string[] {
  return manifest.hiddenListApplied === true
    ? []
    : [
        "非表示の一覧を適用していないスナップショットです。" +
          "redactかfetch --listで適用してください（非表示の依頼がなければ、空の一覧を指定する）",
      ];
}

/**
 * 保存された結果が、今のスナップショットから作ったものかを確かめる。
 * redactの後に計算し直していない結果には、名前が残る。
 */
function checkRecalculation(snapshot: Snapshot, result: RankingResult): string[] {
  const recalculated = calculate(snapshot, result.formula, result.overrides);

  return isDeepStrictEqual({ ...recalculated, id: result.id }, result)
    ? []
    : ["スナップショットから計算し直した結果と一致しません。計算をやり直してください"];
}

// --------------------------------------------------
// 目視する一覧
// --------------------------------------------------

/** GitHubのリポジトリか人への、Markdownのリンクを作る。 */
const githubLink = (path: string) => `[${path}](https://github.com/${path})`;

/** 表か、行がなければ「なし」を作る。 */
function tableOrNone(header: string[], rows: (string | number)[][]): string {
  return rows.length === 0 ? "なし" : table(header, rows);
}

/** 除外したもの、確かめる条件に当てはまる対象、対応付けられなかったものを、言語ごとに並べる。 */
function selectionSections({ formula, excluded, unmapped, oss }: RankingResult): string[] {
  const { implausible } = formula.inflation;

  /** 残った対象の表を作る。 */
  const keptTable = (targets: OssScore[]) =>
    tableOrNone(
      ["対象", "直接利用数", "利用リポジトリ数", "スター数"],
      targets.map((o) => [githubLink(o.repository), o.directDependents, o.dependentRepositories, o.stars]),
    );
  /** 除外したものの表を作る。 */
  const excludedTable = (entries: Exclusion[]) =>
    tableOrNone(
      ["対象", "パッケージ", "直接利用数", "理由"],
      entries.map((e) => [githubLink(e.repository), e.package ?? "", e.directDependents, e.reason]),
    );

  return formula.languages.flatMap(({ id, label }) => {
    const targets = oss.filter(({ language }) => language === id);
    const removed = excluded
      .filter(({ language, reason }) => language === id && reason !== "override")
      .sort((a, b) => b.directDependents - a.directDependents);
    const unmappedPackages = unmapped
      .filter(({ language }) => language === id)
      .sort((a, b) => b.directDependents - a.directDependents);
    if (targets.length === 0 && removed.length === 0 && unmappedPackages.length === 0) return [];

    const small = targets.filter(
      (o) => o.dependentRepositories < REVIEW_SMALL_BELOW && o.stars < REVIEW_SMALL_BELOW,
    );
    // スター数のほかは、水増しの条件2に当てはまるもの。
    const popular = targets.filter(
      (o) =>
        o.stars >= implausible.starsBelow &&
        o.dependentRepositories >= 1 &&
        o.dependentRepositories < implausible.repositoriesBelow &&
        o.directDependents > o.dependentRepositories * implausible.directPerRepositoryAbove,
    );
    const quiet = targets.filter(
      (o) => o.stars >= REVIEW_QUIET.starsFrom && o.activity < REVIEW_QUIET.activityBelow,
    );
    const smallBelow = REVIEW_SMALL_BELOW.toLocaleString("en-US");
    const starsBelow = implausible.starsBelow.toLocaleString("en-US");
    const quietStars = REVIEW_QUIET.starsFrom.toLocaleString("en-US");

    return [
      `### ${label}`,
      `#### 除外した上位${REVIEW_EXCLUDED_COUNT}件`,
      excludedTable(removed.slice(0, REVIEW_EXCLUDED_COUNT)),
      `#### 利用リポジトリ数とスター数がともに${smallBelow}未満で残った対象`,
      keptTable(small),
      `#### スター数が${starsBelow}以上のため、水増しの条件2に当てはまらずに残った対象`,
      keptTable(popular),
      `#### スター数が${quietStars}以上で、総活動量が${REVIEW_QUIET.activityBelow}未満の対象`,
      tableOrNone(
        ["対象", "直接利用数", "スター数", "総活動量"],
        quiet.map((o) => [githubLink(o.repository), o.directDependents, o.stars, o.activity]),
      ),
      `#### GitHubに対応付けられなかった上位${REVIEW_UNMAPPED_COUNT}件`,
      tableOrNone(
        ["パッケージ", "直接利用数"],
        unmappedPackages.slice(0, REVIEW_UNMAPPED_COUNT).map((p) => [p.name, p.directDependents]),
      ),
    ];
  });
}

/**
 * 統合した組を並べる。
 * 所有者が違い、本体のスター数が部品より少ない組を先頭に置く。
 */
function mergedTable(
  { formula, merged }: RankingResult,
  candidates: { language: Language; repository: string; stars: number }[],
): string {
  const stars = new Map(candidates.map((c) => [`${c.language} ${c.repository}`, c.stars]));
  const starsOf = (language: Language, repository: string) => stars.get(`${language} ${repository}`)!;
  const owner = (repository: string) => repository.split("/")[0];
  const isSuspect = ({ language, repository, into }: Merge) =>
    owner(repository) !== owner(into) && starsOf(language, into) < starsOf(language, repository);
  const labels = new Map(formula.languages.map(({ id, label }) => [id, label]));

  return tableOrNone(
    ["言語", "部品", "本体", "部品のスター数", "本体のスター数", "重なり"],
    merged
      .toSorted((a, b) => Number(isSuspect(b)) - Number(isSuspect(a)))
      .map(({ language, repository, into, containment }) => [
        labels.get(language)!,
        githubLink(repository),
        githubLink(into),
        starsOf(language, repository),
        starsOf(language, into),
        containment === null ? "上書き" : `${(containment * 100).toFixed(1)}%`,
      ]),
  );
}

/** 全体と言語別の上位の人を、判定の理由と一緒に並べる。 */
function peopleSections({ accounts }: Snapshot, result: RankingResult): string[] {
  const { formula, people } = result;
  const reasons = new Map(accounts.map(({ login, reason }) => [login.toLowerCase(), reason]));

  /** 順位の順の人の表を作る。 */
  const peopleTable = (entries: Pick<PersonScore, "rank" | "login" | "points">[]) =>
    tableOrNone(
      ["順位", "GitHub名", "点", "判定の理由"],
      entries.map(({ rank, login, points }) => [
        rank,
        githubLink(login),
        points.toFixed(2),
        reasons.get(login.toLowerCase()) ?? "",
      ]),
    );

  return [
    `### 全体の上位${REVIEW_OVERALL_COUNT.toLocaleString("en-US")}人`,
    peopleTable(people.slice(0, REVIEW_OVERALL_COUNT)),
    ...formula.languages.flatMap(({ id, label }) => {
      const entries = languagePeople(result, id).map(({ login, byLanguage }) => ({ login, ...byLanguage[id]! }));

      return entries.length === 0
        ? []
        : [`### ${label}の上位${REVIEW_LANGUAGE_COUNT}人`, peopleTable(entries.slice(0, REVIEW_LANGUAGE_COUNT))];
    }),
  ];
}

// --------------------------------------------------
// 確認
// --------------------------------------------------

/**
 * 公開してよいかを自動で判定し、目で確かめる一覧を作る。
 * snapshotは、resultを計算した入力にする。
 * @see ../../../docs/specification/v0.2/main.ja.md 公開前の確認
 * @see ./check.test.ts
 */
export function checkResult(snapshot: Snapshot, result: RankingResult): CheckReport {
  const { formula, overrides } = result;
  const { candidates } = selectCandidates(snapshot.packages, snapshot.goUsage, formula, overrides);

  const failures = [
    ...checkLimit(result),
    ...checkHiddenList(snapshot),
    ...checkRecalculation(snapshot, result),
    ...checkBudgets(result),
    ...checkEmails(snapshot, result),
    ...checkUnavailable(result, candidatesToFetch(candidates, formula)),
  ];
  const reviewMarkdown = [
    `# 公開前の確認：${result.id}`,
    "## 確認4：対象の選定",
    ...selectionSections(result),
    "## 確認5：統合した組",
    mergedTable(result, candidates),
    "## 確認6：上位の人",
    ...peopleSections(snapshot, result),
  ].join("\n\n");

  return { failures, reviewMarkdown: `${reviewMarkdown}\n` };
}

/**
 * 結果に入っている上書きが、今の一覧と同じかを確かめる。
 * 一覧から名前を消して計算し直していない結果には、名前が残る。
 */
function checkOverrides({ overrides }: RankingResult, current: Overrides): string[] {
  return isDeepStrictEqual(overrides, current)
    ? []
    : ["結果の上書きの一覧が、今のconfig/overrides.jsonと違います。計算をやり直してください"];
}

/** 今の上書きの一覧との比較も含めて、公開してよいかを確かめる。 */
export async function checkForPublication(
  snapshot: Snapshot,
  result: RankingResult,
  overridesPath = join(rootDirectory, "config/overrides.json"),
): Promise<CheckReport> {
  const { failures, reviewMarkdown } = checkResult(snapshot, result);
  const current = await readOverrides(overridesPath);

  return { failures: [...checkOverrides(result, current), ...failures], reviewMarkdown };
}

// --------------------------------------------------
// コマンド
// --------------------------------------------------

/**
 * results/rankings/の結果を確かめて、同じフォルダにreview.mdを書く。
 * 不合格があれば、終了コードを1にする。
 * @see ../cli.ts
 */
export async function checkCommand(
  id: string,
  {
    resultsDirectory = join(rootDirectory, "results"),
    overridesPath,
  }: { resultsDirectory?: string; overridesPath?: string } = {},
): Promise<void> {
  const { result, snapshot } = await readResultAndSnapshot(resultsDirectory, id);

  const { failures, reviewMarkdown } = await checkForPublication(snapshot, result, overridesPath);
  const path = join(resultsDirectory, "rankings", id, "review.md");
  await writeFile(path, reviewMarkdown);
  console.log(path);

  if (failures.length > 0) {
    console.error(["不合格：", ...failures].join("\n"));
    process.exitCode = 1;
  }
}
