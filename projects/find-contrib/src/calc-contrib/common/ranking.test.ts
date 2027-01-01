/** @see ./ranking.ts */
import { describe, expect, it } from "vite-plus/test";

import { accountPerson, rank } from "./ranking.ts";
import { degree } from "./score.ts";
import { contribution } from "./testing.ts";

/** [名前, 点]の組を順位にして、[順位, 名前]の組で返す。 */
const ranks = (rows: [string, number][]) =>
  rank(
    rows.map(([user, points]) => contribution({ user, points })),
    accountPerson,
  ).map(({ rank, name }) => [rank, name]);

describe("rank", () => {
  it("点の高い順に並べ、同じ点は同じ順位にし、0点の人も載せる", () => {
    const points = { carol: 0, erin: 50, bob: 75, dave: 50, alice: 200 };
    expect(ranks(Object.entries(points))).toEqual([
      [1, "alice"],
      [2, "bob"],
      [3, "dave"],
      [3, "erin"],
      [5, "carol"],
    ]);
  });

  it("マイナスの点の人を、0点の人より下にする", () => {
    expect(ranks(Object.entries({ bob: -2, alice: -1, carol: 0, dave: 1 }))).toEqual([
      [1, "dave"],
      [2, "carol"],
      [3, "alice"],
      [4, "bob"],
    ]);
  });

  it("プラスとマイナスを足して0点になる人を、0点の人と同じ順位にする", () => {
    expect(
      ranks([
        ["bob", -0.3],
        ["bob", 0.1],
        ["bob", 0.2],
        ["alice", 0],
      ]),
    ).toEqual([
      [1, "alice"],
      [1, "bob"],
    ]);
  });

  it("足し算の誤差で順位を分けない", () => {
    expect(
      ranks([
        ["b", 0.3],
        ["a", 0.1],
        ["a", 0.2],
      ]),
    ).toEqual([
      [1, "a"],
      [1, "b"],
    ]);
  });

  it("1人の点を足し、種類ごとの点と件数を分ける", () => {
    const [alice] = rank(
      [
        contribution({ kind: "pull_request", points: 100 }),
        contribution({ kind: "review", points: 50 }),
        contribution({ kind: "review", points: 0 }),
      ],
      accountPerson,
    );
    expect(alice).toEqual({
      rank: 1,
      name: "alice_z",
      url: "https://zenn.dev/alice_z",
      points: 150,
      kinds: new Map([
        ["pull_request", { points: 100, count: 1 }],
        ["review", { points: 50, count: 2 }],
      ]),
    });
  });

  it("種類ごとの点も、足し算の誤差を落として、人の点とそろえる", () => {
    // 基準値10で、反応が2、22、5の記事。
    const [alice] = rank(
      [2, 22, 5].map((count) => contribution({ points: 100 * degree(count, 10) })),
      accountPerson,
    );
    expect(alice?.kinds.get("article")?.points).toBe(alice?.points);
  });
});

describe("accountPerson", () => {
  it("serviceと、userId（なければuser）の組を1人とする", () => {
    expect(accountPerson(contribution()).key).not.toBe(
      accountPerson(contribution({ service: "qiita" })).key,
    );
    expect(accountPerson(contribution({ userId: "1", user: "old" })).key).toBe(
      accountPerson(contribution({ userId: "1", user: "new" })).key,
    );
  });

  it("表示名が空なら、IDを名前にする", () => {
    expect(accountPerson(contribution({ user: "", userId: "u1" })).name).toBe("u1");
  });
});
