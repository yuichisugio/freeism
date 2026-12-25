import type { RankingResult } from "../commands/calculate.ts";
import { compareText } from "./candidates.ts";
import type { PersonScore } from "./score.ts";
import type { Language } from "./types.ts";

/** 一致数と言語の割合を数える、上位の人数。 */
const topCount = 100;
/** 順位の動きを調べる人の、順位の下限。 */
const movedRankLimit = 1000;
/** 順位の動いた人を出す人数。 */
const movedCount = 50;

/** 小文字のGitHub名を返す。 */
const nameOf = ({ login }: PersonScore) => login.toLowerCase();

/** Markdownの表を作る。 */
export function table(header: string[], rows: (string | number)[][]): string {
  return [header, header.map(() => "---"), ...rows].map((cells) => `| ${cells.join(" | ")} |`).join("\n");
}

// --------------------------------------------------
// 上位の一致数
// --------------------------------------------------

/** 指定した言語に点のある人を、言語別の順位、GitHub名の順に並べる。 */
export function languagePeople({ people }: RankingResult, language: Language): PersonScore[] {
  return people
    .filter(({ byLanguage }) => byLanguage[language])
    .sort(
      (a, b) => a.byLanguage[language]!.rank - b.byLanguage[language]!.rank || compareText(nameOf(a), nameOf(b)),
    );
}

/** 並び順の先頭100人どうしの一致数を、「一致数 / 分母」にする。 */
function matchCount(before: PersonScore[], after: PersonScore[]): string {
  const beforeNames = new Set(before.slice(0, topCount).map(nameOf));
  const matched = after.slice(0, topCount).filter((person) => beforeNames.has(nameOf(person)));

  return `${matched.length} / ${Math.min(topCount, Math.max(before.length, after.length))}`;
}

// --------------------------------------------------
// 順位の動き
// --------------------------------------------------

/**
 * 順位が大きく動いた人の行を、差の大きい順に作る。
 * 片方にいない人の順位は、いない側の人数＋1とみなす。
 * 両方にいて順位が同じ人は出さない。
 */
function movedRows(before: RankingResult, after: RankingResult): string[][] {
  const beforeByName = new Map(before.people.map((person) => [nameOf(person), person]));
  const afterByName = new Map(after.people.map((person) => [nameOf(person), person]));

  return [...new Set([...beforeByName.keys(), ...afterByName.keys()])]
    .map((name) => {
      const old = beforeByName.get(name);
      const current = afterByName.get(name);
      const oldRank = old?.rank ?? before.people.length + 1;
      const currentRank = current?.rank ?? after.people.length + 1;

      return {
        name,
        old,
        current,
        bestRank: Math.min(oldRank, currentRank),
        distance: Math.abs(currentRank - oldRank),
      };
    })
    .filter(
      ({ old, current, bestRank, distance }) => bestRank <= movedRankLimit && (distance > 0 || !old || !current),
    )
    .sort((a, b) => b.distance - a.distance || a.bestRank - b.bestRank || compareText(a.name, b.name))
    .slice(0, movedCount)
    .map(({ old, current }) => [
      (current ?? old)!.login,
      String(old?.rank ?? "なし"),
      String(current?.rank ?? "なし"),
      old?.points.toFixed(2) ?? "なし",
      current?.points.toFixed(2) ?? "なし",
    ]);
}

// --------------------------------------------------
// 言語の割合
// --------------------------------------------------

/** 全体の上位100人の点に占める、指定した言語の点の割合を百分率で求める。 */
function languageShare({ people }: RankingResult, language: Language): number {
  const top = people.slice(0, topCount);
  const total = top.reduce((sum, { points }) => sum + points, 0);
  const inLanguage = top.reduce((sum, { byLanguage }) => sum + (byLanguage[language]?.points ?? 0), 0);

  return (inLanguage / total) * 100;
}

// --------------------------------------------------
// 出力
// --------------------------------------------------

/**
 * 2つの結果の違いを、Markdownにする。
 * @see ../../../docs/specification/v0.2/main.ja.md 版の比較
 * @see ./compare.test.ts
 */
export function compareResults(before: RankingResult, after: RankingResult): string {
  const labels = new Map(
    [...before.formula.languages, ...after.formula.languages].map(({ id, label }) => [id, label]),
  );
  const languages = [...labels]
    .map(([id, label]) => ({
      id,
      label,
      beforePeople: languagePeople(before, id),
      afterPeople: languagePeople(after, id),
    }))
    .filter(({ beforePeople, afterPeople }) => beforePeople.length > 0 || afterPeople.length > 0);

  const matches = table(
    ["範囲", "一致数"],
    [
      ["全体", matchCount(before.people, after.people)],
      ...languages.map(({ label, beforePeople, afterPeople }) => [label, matchCount(beforePeople, afterPeople)]),
    ],
  );
  const moved = table(["GitHub名", "前の順位", "後の順位", "前の点", "後の点"], movedRows(before, after));
  const shares = table(
    ["言語", "前（%）", "後（%）", "変化（ポイント）"],
    languages.map(({ id, label }) => {
      const old = languageShare(before, id);
      const current = languageShare(after, id);
      return [label, old.toFixed(1), current.toFixed(1), (current - old).toFixed(1)];
    }),
  );

  return [
    `# 版の比較：${before.id} → ${after.id}`,
    "## 上位100人の一致数",
    matches,
    "## 順位が大きく動いた人",
    moved,
    "## 言語ごとの点の割合",
    shares,
  ].join("\n\n");
}
