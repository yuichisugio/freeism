/** @see ./csv.ts */
import { describe, expect, it } from "vite-plus/test";

import type { Contribution } from "./contribution.ts";
import { pointsCsvs, rankingCsv } from "./csv.ts";
import { accountPerson, rank } from "./ranking.ts";
import { contribution } from "./testing.ts";

/** PointsのCSVの、見出しを除いた行を返す。 */
const rows = (contributions: Contribution[]) =>
  [...pointsCsvs(contributions, { folder: "article-zenn" })].flatMap((csv) =>
    csv.trimEnd().split("\n").slice(1),
  );

describe("rankingCsv", () => {
  it("種類ごとの点と件数の列を付け、点は小数第1位まで表示する", () => {
    const people = rank([contribution({ points: 12.345 })], accountPerson);
    expect(rankingCsv(people, ["article", "answer"])).toBe(
      "rank,name,points,article_points,article_count,answer_points,answer_count,url\n" +
        "1,alice_z,12.3,12.3,1,0.0,0,https://zenn.dev/alice_z\n",
    );
  });

  it("マイナスの点を表示し、小数第1位で0になる点には符号を付けない", () => {
    const points = { alice: -0.04, bob: -12.35, carol: -0 };
    const people = rank(
      Object.entries(points).map(([user, value]) => contribution({ user, points: value })),
      accountPerson,
    );
    const lines = rankingCsv(people, ["article"]).trimEnd().split("\n").slice(1);
    expect(lines.map((line) => line.split(",").slice(0, 5).join(","))).toEqual([
      "1,carol,0.0,0.0,1",
      "2,alice,0.0,0.0,1",
      "3,bob,-12.3,-12.3,1",
    ]);
  });

  it('「,」「"」、改行のある名前を囲む', () => {
    const people = rank([contribution({ user: 'a,"b"\nc' })], accountPerson);
    expect(rankingCsv(people, [])).toBe(
      'rank,name,points,url\n1,"a,""b""\nc",50.0,https://zenn.dev/alice_z\n',
    );
  });

  it.each(["=", "+", "-", "@", "\t", "\r", "\n"])(
    "計算式として読まれる文字（%j）で始まる名前は、先頭に「'」を付ける",
    (start) => {
      const people = rank([contribution({ user: `${start}SUM(A1)` })], accountPerson);
      expect(rankingCsv(people, [])).toContain(`'${start}SUM(A1)`);
    },
  );

  it("「'」を付けてから囲み、途中の「=」は変えない", () => {
    const names = ["=a,b", "a=b"];
    const people = rank(
      names.map((user) => contribution({ user })),
      accountPerson,
    );
    expect(rankingCsv(people, []).split("\n").slice(1, 3)).toEqual([
      '1,"\'=a,b",50.0,https://zenn.dev/alice_z',
      "1,a=b,50.0,https://zenn.dev/alice_z",
    ]);
  });
});

describe("pointsCsvs", () => {
  it("見出しと引用符を、points-csv.shと同じにする", () => {
    const [csv] = pointsCsvs([contribution({ target: "hono" })], {
      folder: "article-zenn",
      criterionId: "axis",
    });
    expect(csv).toBe(
      '"recipientProfileUrl","recipientAccountsOrigin","recipientAccountsUserId","recipientProvider","recipientProviderAccountId","recipientProviderUsername","evaluationCriterionId","amount","evaluationAt","memo"\n' +
        '"","","","zenn","","alice_z","axis",50,"2026-11","article-zenn hono"\n',
    );
  });

  it("アカウント、月、targetの組ごとに1行にし、四捨五入して0の行を出さない", () => {
    expect(
      rows([
        contribution({ points: 30.4 }),
        contribution({ points: 20.2 }),
        contribution({ points: 7, date: "2026-10-01T00:00:00Z" }),
        contribution({ points: 8, target: "hono" }),
        contribution({ points: 0.4, user: "bob" }),
      ]),
    ).toEqual([
      '"","","","zenn","","alice_z","",51,"2026-11","article-zenn"',
      '"","","","zenn","","alice_z","",7,"2026-10","article-zenn"',
      '"","","","zenn","","alice_z","",8,"2026-11","article-zenn hono"',
    ]);
  });

  it("マイナスの合計も出し、0からの遠さで四捨五入して、0になる行を出さない", () => {
    const amounts = (...points: number[]) =>
      rows(points.map((value, index) => contribution({ user: `u${index}`, points: value }))).map(
        (line) => line.split(",")[7],
      );
    expect(amounts(-20.4, -2.5, 2.5)).toEqual(["-20", "-3", "3"]);
    expect(amounts(-0.4, 0.4, -0)).toEqual([]);
    expect(rows([contribution({ points: 30 }), contribution({ points: -30 })])).toEqual([]);
  });

  it("足し算の誤差で、四捨五入の結果を変えない", () => {
    // そのまま足すと1.4999999999999998になる。
    const points = [0.7, 0.7, 0.1];
    expect(rows(points.map((value) => contribution({ points: value })))[0]).toContain(",2,");
  });

  it("GitHubは数値のID、Stack OverflowはユーザーIDをユーザー名の列に入れる", () => {
    expect(
      rows([
        contribution({ service: "github", userId: "123" }),
        contribution({ service: "stack-overflow", userId: "456" }),
      ]),
    ).toEqual([
      '"","","","github","123","","",50,"2026-11","article-zenn"',
      '"","","","stackoverflow","","456","",50,"2026-11","article-zenn"',
    ]);
  });

  it("ZennとQiitaはユーザー名で、「@」を含むQiitaの名前とほかのサービスはURLで指定する", () => {
    const user = (service: string, name: string) =>
      contribution({ service, user: name, userUrl: `https://example.com/${name}` });
    expect(
      rows([
        user("zenn", "alice_z"),
        user("qiita", "Alice-1"),
        user("qiita", "alice@github"),
        user("dev-to", "alice"),
      ]).map((row) => row.split(",").slice(0, 6).join(",")),
    ).toEqual([
      '"","","","zenn","","alice_z"',
      '"","","","qiita","","Alice-1"',
      '"https://example.com/alice@github","","","","",""',
      '"https://example.com/alice","","","","",""',
    ]);
  });

  it("targetがnullなら、memoはフォルダ名だけにする", () => {
    expect(rows([contribution()])[0]).toMatch(/,"article-zenn"$/);
  });

  it("1,001行なら2つに分け、どちらにも見出しを付ける", () => {
    const many = Array.from({ length: 1001 }, (_, index) => contribution({ user: `u${index}` }));
    const csvs = [...pointsCsvs(many, { folder: "article-zenn" })];
    expect(csvs.map((csv) => csv.trimEnd().split("\n").length)).toEqual([1001, 2]);
    expect(csvs.every((csv) => csv.startsWith('"recipientProfileUrl",'))).toBe(true);
  });
});
