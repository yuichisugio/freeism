import { describe, expect, it } from "vite-plus/test";

import { getRouter } from "./router";
import { searchChoiceOf, searchChoicesOf, searchPageOf, searchTextOf } from "./search-params";

/**
 * Routerのクエリを読んで書き戻した文字列を返す。
 */
function roundTrip(searchStr: string): string {
  const { parseSearch, stringifySearch } = getRouter().options;
  return stringifySearch(parseSearch(searchStr));
}

/**
 * Routerのクエリの読み書きを確かめる。
 * @see ./search-params.ts
 * @see ./router.tsx
 */
describe("経路のクエリ", () => {
  it("OAuth Providerの署名付きのクエリは、読み書きしても同じ文字列に戻る", () => {
    const signed = new URLSearchParams([
      ["response_type", "code"],
      ["client_id", "client_123"],
      ["redirect_uri", "https://client.example.com/callback?from=points"],
      ["scope", "openid profile points:edit"],
      ["state", "12345678901234567890"],
      ["claims", '{"userinfo": {"name": null}}'],
      ["resource", "https://points.example.com/api/v1"],
      ["exp", "1700000000"],
      ["ba_param", "client_id"],
      ["ba_param", "exp"],
      ["ba_param", "scope"],
      ["sig", "1e5"],
    ]).toString();

    expect(roundTrip(`?${signed}`)).toBe(`?${signed}`);
  });

  it("同じ名前の値は配列で読み、同じ名前で並べて書く", () => {
    const { parseSearch, stringifySearch } = getRouter().options;

    expect(parseSearch("?tag=a&tag=b&page=2")).toEqual({ tag: ["a", "b"], page: 2 });
    expect(stringifySearch({ tag: ["a", "b"], page: 2 })).toBe("?tag=a&tag=b&page=2");
  });

  it("同じ文字列に戻る数値と真偽値だけを、その型で読む", () => {
    expect(
      getRouter().options.parseSearch(
        "?welcome=1&flag=true&zero=007&big=12345678901234567890&inf=Infinity",
      ),
    ).toEqual({
      welcome: 1,
      flag: true,
      zero: "007",
      big: "12345678901234567890",
      inf: "Infinity",
    });
  });

  it("Objectの既定のキーと同じ名前の値も、読み書きしても同じ文字列に戻る", () => {
    expect(roundTrip("?constructor=x&hasOwnProperty=1")).toBe("?constructor=x&hasOwnProperty=1");
    expect(roundTrip("?__proto__=x&a=1")).toBe("?__proto__=x&a=1");
  });

  it("値のない項目は書かず、空のクエリは空文字列にする", () => {
    expect(getRouter().options.stringifySearch({ error: undefined })).toBe("");
  });
});

/**
 * 画面の`validateSearch`で使う、クエリの値の読み方を確かめる。
 */
describe("クエリの値の読み方", () => {
  const parse = (searchStr: string) => getRouter().options.parseSearch(searchStr);

  it("検索語は、数値・真偽値として読んだ値も文字列に戻し、複数あれば最初の値とする", () => {
    expect(searchTextOf(parse("?q=123").q)).toBe("123");
    expect(searchTextOf(parse("?q=true").q)).toBe("true");
    expect(searchTextOf(parse("?q=a&q=b").q)).toBe("a");
    expect(searchTextOf(parse("?q=%E5%B1%B1%E7%94%B0").q)).toBe("山田");
    expect(searchTextOf(parse("").q)).toBeUndefined();
  });

  it("ページは2以上の整数だけを読み、1ページ目と正しくない値は書かない", () => {
    expect(searchPageOf(parse("?page=3").page)).toBe(3);
    expect(searchPageOf(parse("?page=1").page)).toBeUndefined();
    expect(searchPageOf(parse("?page=0").page)).toBeUndefined();
    expect(searchPageOf(parse("?page=1.5").page)).toBeUndefined();
    expect(searchPageOf(parse("?page=x").page)).toBeUndefined();
  });

  it("選択肢は、1件でも複数でも、選択肢にある値だけを選択肢の順に読む", () => {
    const choices = ["USER", "EVALUATION_CRITERION", "POINT_PACKAGE"] as const;

    expect(searchChoicesOf(parse("?types=POINT_PACKAGE").types, choices)).toEqual([
      "POINT_PACKAGE",
    ]);
    expect(
      searchChoicesOf(parse("?types=POINT_PACKAGE&types=USER&types=USER&types=x").types, choices),
    ).toEqual(["USER", "POINT_PACKAGE"]);
    expect(searchChoicesOf(parse("?types=x").types, choices)).toBeUndefined();
    expect(searchChoiceOf(parse("?sort=NAME").sort, ["NAME", "CREATED_AT_ASC"])).toBe("NAME");
    expect(searchChoiceOf(parse("?sort=name").sort, ["NAME"])).toBeUndefined();
  });
});
