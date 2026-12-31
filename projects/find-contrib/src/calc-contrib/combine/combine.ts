/**
 * 複数の評価の貢献から重なりを除き、人ごとにまとめる単位を決める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「合算」
 * @see ./combine.test.ts
 */
import type { Contribution } from "../common/contribution.ts";
import { accountPerson, type Person } from "../common/ranking.ts";

/**
 * kind、url、date、userUrl、targetが同じ貢献は、点の大きい1件だけを残す。
 */
export function mergeDuplicates(contributions: Iterable<Contribution>): Contribution[] {
  const merged = new Map<string, Contribution>();
  for (const contribution of contributions) {
    const { kind, url, date, userUrl, target } = contribution;
    const key = JSON.stringify([kind, url, date, userUrl, target]);
    const kept = merged.get(key);
    if (!kept || contribution.points > kept.points) merged.set(key, contribution);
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
