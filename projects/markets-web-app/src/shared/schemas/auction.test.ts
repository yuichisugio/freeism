import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import {
  auctionInputSchema,
  auctionQuantitySchema,
  extensionSecondsSchema,
  maxExtensionsSchema,
  quantitySchema,
  weightSchema,
} from "./auction.ts";

describe.each([
  { name: "希望数量", schema: quantitySchema, accepted: [1, 501], rejected: [0, -1, 1.5, "1"] },
  { name: "販売数量", schema: auctionQuantitySchema, accepted: [1, 500], rejected: [0, 501, 1.5] },
  {
    name: "重み",
    schema: weightSchema,
    accepted: [1, 9007199254740991],
    rejected: [0, 0.5, 9007199254740992],
  },
  {
    name: "終了延長の秒数",
    schema: extensionSecondsSchema,
    accepted: [1, 3600],
    rejected: [0, 3601, 1.5],
  },
  {
    name: "延長回数の上限",
    schema: maxExtensionsSchema,
    accepted: [1, 100],
    rejected: [0, 101, 1.5],
  },
])("$name", ({ schema, accepted, rejected }) => {
  it.each(accepted)("%s を受け付ける", (input) => {
    expect(v.is(schema, input)).toBe(true);
  });

  it.each(rejected)("%j を拒否する", (input) => {
    expect(v.is(schema, input)).toBe(false);
  });
});

describe("auctionInputSchema", () => {
  const INPUT = {
    title: "商品",
    pointsConnectionId: "connection",
    evaluationCriteria: [{ evaluationCriterionId: "x", weight: 1 }],
    quantity: 1,
    startsAt: "2026-07-11T21:00:00+09:00",
    endsAt: "2026-07-12T12:00:00Z",
  };
  const parse = (overrides: object) => v.parse(auctionInputSchema, { ...INPUT, ...overrides });

  /** 誤りのある項目を並べる。 */
  function findInvalidFields(overrides: object) {
    const { issues = [] } = v.safeParse(auctionInputSchema, { ...INPUT, ...overrides });
    return issues.map((issue) => v.getDotPath(issue));
  }

  it("任意の項目を省くか`null`にすると、値がないものとしてそろえる", () => {
    const expected = {
      ...INPUT,
      description: null,
      externalUrls: [],
      pointPackages: [],
      startsAt: new Date("2026-07-11T12:00:00Z"),
      endsAt: new Date("2026-07-12T12:00:00Z"),
      buyNowPrice: null,
      extensionThresholdSeconds: null,
      extensionDurationSeconds: null,
      maxExtensions: null,
    };
    expect(parse({})).toEqual(expected);
    expect(
      parse({
        description: null,
        externalUrls: null,
        buyNowPrice: null,
        extensionThresholdSeconds: null,
        extensionDurationSeconds: null,
        maxExtensions: null,
      }),
    ).toEqual(expected);
  });

  it("タイトルをNFCにして前後の空白を除き、説明の改行をLFにそろえ、即決価格の末尾の0を除く", () => {
    expect(
      parse({
        title: " \u304b\u3099 \n",
        description: " \u304b\u3099\r\n\t次\n",
        buyNowPrice: "1.50",
      }),
    ).toMatchObject({ title: "\u304c", description: " \u304c\n\t次\n", buyNowPrice: "1.5" });
  });

  it.each([
    ["title", "𠮷".repeat(120), "𠮷".repeat(121)],
    ["description", "𠮷".repeat(4000), "𠮷".repeat(4001)],
  ])("%sの長さを、コードポイントで数える", (field, longest, tooLong) => {
    expect(findInvalidFields({ [field]: longest })).toEqual([]);
    expect(findInvalidFields({ [field]: tooLong })).toEqual([field]);
    expect(findInvalidFields({ [field]: "" })).toEqual([field]);
  });

  it("タイトルの途中の改行と制御文字、説明のLFとタブ以外の制御文字を拒否する", () => {
    for (const title of ["a\nb", "a\tb", "a\u0000b", "a\u0085b", "a\u2028b"]) {
      expect(findInvalidFields({ title })).toEqual(["title"]);
    }
    for (const description of ["a\rb", "a\u0000b", "a\u007fb"]) {
      expect(findInvalidFields({ description })).toEqual(["description"]);
    }
  });

  it("外部参照URLを、標準のURLパーサーで正規化する", () => {
    expect(
      parse({
        externalUrls: ["HTTPS://日本.Example:443/a/../b c?q=あ", "https://example.com:8443"],
      }),
    ).toHaveProperty("externalUrls", [
      "https://xn--wgv71a.example/b%20c?q=%E3%81%82",
      "https://example.com:8443/",
    ]);
  });

  it.each([
    "http://example.com/",
    "javascript:alert(1)",
    "/relative",
    "https://user@example.com/",
    "https://:password@example.com/",
    "https://example.com/#fragment",
    "https://example.com/#",
    "https://example.com/a\nb",
  ])("外部参照URLの%jを拒否する", (url) => {
    expect(findInvalidFields({ externalUrls: ["https://example.com/", url] })).toEqual([
      "externalUrls.1",
    ]);
  });

  it("外部参照URLは5件まで、1件は2,048バイトまでとする", () => {
    const longest = `https://example.com/${"a".repeat(2_028)}`;
    expect(findInvalidFields({ externalUrls: Array(5).fill(longest) })).toEqual([]);
    expect(findInvalidFields({ externalUrls: [`${longest}a`] })).toEqual(["externalUrls.0"]);
    // 日本語の1文字は、保存する値では9バイトになる。
    const withJapanese = (length: number) => [`https://example.com/${"あ".repeat(length)}`];
    expect(findInvalidFields({ externalUrls: withJapanese(225) })).toEqual([]);
    expect(findInvalidFields({ externalUrls: withJapanese(226) })).toEqual(["externalUrls.0"]);
    expect(findInvalidFields({ externalUrls: Array(6).fill("https://example.com/") })).toEqual([
      "externalUrls",
    ]);
  });

  it("パッケージも評価軸もなければ拒否する", () => {
    expect(findInvalidFields({ evaluationCriteria: [] })).toEqual(["pointPackages"]);
    expect(
      findInvalidFields({
        evaluationCriteria: undefined,
        pointPackages: [{ pointPackageId: "x", weight: 1 }],
      }),
    ).toEqual([]);
  });

  it("同じパッケージと同じ評価軸を、重ねて指定させない", () => {
    expect(
      findInvalidFields({
        pointPackages: ["a", "b", "a"].map((pointPackageId) => ({ pointPackageId, weight: 1 })),
        evaluationCriteria: ["a", "a"].map((evaluationCriterionId) => ({
          evaluationCriterionId,
          weight: 1,
        })),
      }),
    ).toEqual(["pointPackages.2", "evaluationCriteria.1"]);
  });

  it("パッケージと評価軸は、それぞれ100件までとする", () => {
    const pointPackages = Array.from({ length: 101 }, (_, index) => ({
      pointPackageId: `p${index}`,
      weight: 1,
    }));
    const evaluationCriteria = Array.from({ length: 101 }, (_, index) => ({
      evaluationCriterionId: `c${index}`,
      weight: 1,
    }));

    expect(findInvalidFields({ pointPackages, evaluationCriteria })).toEqual([
      "pointPackages",
      "evaluationCriteria",
    ]);
    expect(
      findInvalidFields({
        pointPackages: pointPackages.slice(1),
        evaluationCriteria: evaluationCriteria.slice(1),
      }),
    ).toEqual([]);
  });

  it("開始が終了より前でなければ拒否する", () => {
    expect(findInvalidFields({ endsAt: "2026-07-11T12:00:00Z" })).toEqual(["startsAt"]);
    expect(findInvalidFields({ endsAt: "2026-07-11T12:00:00.001Z" })).toEqual([]);
  });

  it("終了延長の項目は、3つすべてか、なしとする", () => {
    const rule = { extensionThresholdSeconds: 60, extensionDurationSeconds: 60, maxExtensions: 1 };
    expect(findInvalidFields(rule)).toEqual([]);
    expect(findInvalidFields({ ...rule, maxExtensions: undefined })).toEqual(["maxExtensions"]);
    expect(findInvalidFields({ maxExtensions: 1 })).toEqual([
      "extensionThresholdSeconds",
      "extensionDurationSeconds",
    ]);
  });

  it("離れた項目の誤りも、まとめて返す", () => {
    expect(
      findInvalidFields({
        title: "",
        quantity: 501,
        startsAt: "2026-07-13T00:00:00Z",
        maxExtensions: 101,
        buyNowPrice: "1e3",
      }),
    ).toEqual(["title", "quantity", "buyNowPrice", "maxExtensions", "startsAt"]);
  });
});
