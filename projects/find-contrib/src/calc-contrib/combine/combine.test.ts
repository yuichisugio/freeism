/** @see ./combine.ts */
import { describe, expect, it } from "vite-plus/test";

import type { Contribution } from "../common/contribution.ts";
import { pointsCsvs } from "../common/csv.ts";
import { rank } from "../common/ranking.ts";
import { contribution } from "../common/testing.ts";
import { combinedPerson, mergeDuplicates, periodOf } from "./combine.ts";

/** 1つのファイルの貢献を、合算の順位にする。 */
const combine = (contributions: Contribution[]) =>
  rank(mergeDuplicates([contributions]), combinedPerson);

/** サービス、ユーザー名、点が分かる貢献を作る。 */
const row = (service: string, user: string, points: number, changes: Partial<Contribution> = {}) =>
  contribution({
    service,
    user,
    userUrl: `https://${service}.example/${user}`,
    url: `https://${service}.example/${user}/${points}`,
    github: null,
    points,
    ...changes,
  });

describe("periodOf", () => {
  const period = (...dates: string[]) => periodOf(dates.map((date) => contribution({ date })));

  it("貢献の最初の月から最後の月までを、並びに関係なく返す", () => {
    expect(period("2027-01-01T00:00:00Z", "2026-11-03T00:00:00Z", "2026-12-31T23:59:59Z")).toBe(
      "2026-11〜2027-01",
    );
    expect(period("2026-11-03T00:00:00Z", "2026-11-30T23:59:59Z")).toBe("2026-11");
    expect(period()).toBe("なし");
  });
});

describe("合算", () => {
  it("仕様書の計算例の順位になる", () => {
    const ranking = combine([
      row("github", "alice", 10, { kind: "opened_pull_request", github: "alice" }),
      row("github", "alice", 100, { kind: "pull_request", github: "alice" }),
      row("github", "alice", 50, { kind: "review", github: "alice" }),
      row("github", "alice", 7.5, { kind: "comment", github: "alice" }),
      row("zenn", "alice_z", 50, { github: "alice" }),
      row("qiita", "bob", 75),
      row("zenn", "carol", 0),
      row("stack-overflow", "dave", 50, { kind: "answer" }),
      row("open-collective", "erin", 50, { kind: "sponsorship" }),
      ...["2026-09", "2026-10", "2026-11"].map((month) =>
        row("github", "heidi", 20, { kind: "sponsorship", date: `${month}-01T00:00:00Z` }),
      ),
      ...["2026-10", "2026-11"].map((month) =>
        row("open-collective", "grace", 30, {
          kind: "administration",
          date: `${month}-01T00:00:00Z`,
        }),
      ),
      row("chrome-web-store", "frank", 72, { kind: "extension" }),
    ]);

    expect(ranking.map(({ rank, name, points }) => [rank, name, points])).toEqual([
      [1, "alice", 217.5],
      [2, "bob", 75],
      [3, "frank", 72],
      [4, "grace", 60],
      [4, "heidi", 60],
      [6, "dave", 50],
      [6, "erin", 50],
      [8, "carol", 0],
    ]);
  });

  it("マイナスの点を、ほかの評価の点から引く", () => {
    const ranking = combine([
      row("github", "alice", -20, { kind: "comment", github: "alice" }),
      row("zenn", "alice_z", 50, { github: "alice" }),
      row("github", "bob", -20, { kind: "comment", github: "bob" }),
      row("qiita", "carol", 0),
    ]);

    expect(ranking.map(({ rank, name, points }) => [rank, name, points])).toEqual([
      [1, "alice", 30],
      [2, "carol", 0],
      [3, "bob", -20],
    ]);
  });

  it("GitHub名は大文字と小文字を区別せずに1人にまとめ、プロフィールをGitHubにする", () => {
    const ranking = combine([
      row("zenn", "alice_z", 50, { github: "Alice" }),
      row("qiita", "alice_q", 25, { github: "alice" }),
    ]);

    expect(ranking).toMatchObject([{ name: "Alice", url: "https://github.com/Alice", points: 75 }]);
  });

  it("サービスが違う同じユーザー名や、同じ表示名でIDが違う作者を、別の人にする", () => {
    const ranking = combine([
      row("zenn", "bob", 1),
      row("qiita", "bob", 2),
      row("chrome-web-store", "carol", 3, { userId: "u1" }),
      row("chrome-web-store", "carol", 4, { userId: "u2" }),
    ]);

    expect(ranking).toHaveLength(4);
  });

  it("GitHub名でまとめた人は、キーの文字列が似たアカウントと別の人にする", () => {
    const byName = combinedPerson(row("zenn", "a", 1, { github: "github:alice" }));
    const byAccount = combinedPerson(row("github", "alice", 1));

    expect(byName.key).not.toBe(byAccount.key);
  });

  it("githubがなく表示名が空なら、IDを名前にする", () => {
    expect(combinedPerson(row("chrome-web-store", "", 1, { userId: "u1" })).name).toBe("u1");
  });
});

describe("mergeDuplicates", () => {
  it("同じ貢献が2つのファイルにあれば、点の大きい1件だけを数える", () => {
    const small = contribution({ points: 40 });
    const large = contribution({ points: 50 });

    expect(mergeDuplicates([[small], [large]])).toEqual([large]);
    expect(mergeDuplicates([[large], [small]])).toEqual([large]);
  });

  it("1つのファイルの中で同じものは、同時に付けた2つのラベルのように、別の貢献とする", () => {
    const label = contribution({ kind: "label", points: 2 });

    expect(mergeDuplicates([[label, label]])).toEqual([label, label]);
    expect(mergeDuplicates([[label, label], [label]])).toEqual([label, label]);
  });

  it.each([
    { kind: "review" },
    { url: "https://zenn.dev/alice_z/articles/other" },
    { date: "2026-11-04T00:00:00Z" },
    { userUrl: "https://zenn.dev/other" },
    { target: "hono" },
  ])("%oが違えば、別の貢献にする", (changes) => {
    expect(mergeDuplicates([[contribution()], [contribution(changes)]])).toHaveLength(2);
  });
});

describe("PointsのCSV", () => {
  it("GitHub名でまとめずに、アカウントごとに出す", () => {
    const [csv] = pointsCsvs(
      mergeDuplicates([
        [row("zenn", "alice_z", 50, { github: "alice" })],
        [row("qiita", "alice_q", 25, { github: "alice" })],
      ]),
      { folder: "calc-contrib" },
    );

    expect(csv?.trimEnd().split("\n").slice(1)).toEqual([
      '"","","","zenn","","alice_z","",50,"2026-11","calc-contrib"',
      '"","","","qiita","","alice_q","",25,"2026-11","calc-contrib"',
    ]);
  });
});
