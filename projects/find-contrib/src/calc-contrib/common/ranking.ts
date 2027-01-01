/**
 * 貢献を人ごとに合計して、順位を付ける。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「出力」
 * @see ./ranking.test.ts
 */
import { accountKey, type Contribution } from "./contribution.ts";
import { trimError } from "./score.ts";

/** 順位の1行にまとめる単位。 */
export type Person = { key: string; name: string; url: string };

export type RankedPerson = {
  rank: number;
  name: string;
  url: string;
  points: number;
  kinds: Map<string, { points: number; count: number }>;
};

/**
 * アカウントを1人とする。
 * 評価のフォルダで使う。
 * 表示名が空なら、IDを名前にする。
 */
export function accountPerson(contribution: Contribution): Person {
  return {
    key: accountKey(contribution),
    name: contribution.user || (contribution.userId ?? ""),
    url: contribution.userUrl,
  };
}

/**
 * 点の高い順の順位を返す。
 * 同じ点は同じ順位にし、名前の順に並べる。
 */
export function rank(
  contributions: Iterable<Contribution>,
  personOf: (contribution: Contribution) => Person,
): RankedPerson[] {
  const people = new Map<string, RankedPerson>();
  for (const contribution of contributions) {
    const { key, name, url } = personOf(contribution);
    let person = people.get(key);
    if (!person) {
      person = { rank: 0, name, url, points: 0, kinds: new Map() };
      people.set(key, person);
    }
    person.points += contribution.points;

    const kind = person.kinds.get(contribution.kind) ?? { points: 0, count: 0 };
    person.kinds.set(contribution.kind, {
      points: kind.points + contribution.points,
      count: kind.count + 1,
    });
  }

  const ranked = [...people.values()];
  for (const person of ranked) {
    person.points = trimError(person.points);
    for (const kind of person.kinds.values()) kind.points = trimError(kind.points);
  }
  ranked.sort((a, b) => b.points - a.points || (a.name < b.name ? -1 : Number(a.name > b.name)));
  ranked.forEach((person, index) => {
    const previous = ranked[index - 1];
    person.rank = previous?.points === person.points ? previous.rank : index + 1;
  });
  return ranked;
}
