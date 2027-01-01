/**
 * 複数の評価の貢献から重なりを除き、人ごとにまとめる単位と、表示する期間を決める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「合算」
 * @see ./combine.test.ts
 */
import { formatPeriod } from "../../infra/common/period.ts";
import type { Contribution } from "../common/contribution.ts";
import { accountPerson, type Person } from "../common/ranking.ts";

/**
 * いくつかのファイルにある、kind、url、date、userUrl、targetが同じ貢献は、点の大きい1件だけを残す。
 * 1つのファイルの中で同じものは、同時に付けた2つのラベルのような別の貢献なので、どちらも残す。
 */
export function mergeDuplicates(files: Contribution[][]): Contribution[] {
  const merged = new Map<string, Contribution>();
  for (const contributions of files) {
    const counts = new Map<string, number>();
    for (const contribution of contributions) {
      const { kind, url, date, userUrl, target } = contribution;
      const same = JSON.stringify([kind, url, date, userUrl, target]);
      const count = (counts.get(same) ?? 0) + 1;
      counts.set(same, count);

      const key = `${same}${count}`;
      const kept = merged.get(key);
      if (!kept || contribution.points > kept.points) merged.set(key, contribution);
    }
  }
  return [...merged.values()];
}

/**
 * GitHub名があれば、大文字と小文字を区別せずに、その名前の1人とする。
 * なければ、アカウントを1人とする。
 */
export function combinedPerson(contribution: Contribution): Person {
  const { github } = contribution;
  if (!github) return accountPerson(contribution);
  return {
    // アカウントのキーはサービス名で始まるため、「@」で始めて重ならないようにする。
    key: `@${github.toLowerCase()}`,
    name: github,
    url: `https://github.com/${github}`,
  };
}

/** 貢献の最初の月から最後の月までを、表示する文字列にする。 */
export function periodOf(contributions: Contribution[]): string {
  const months = [...new Set(contributions.map(({ date }) => date.slice(0, 7)))].sort();
  return months.length === 0 ? "なし" : formatPeriod(months[0]!, months.at(-1)!);
}
