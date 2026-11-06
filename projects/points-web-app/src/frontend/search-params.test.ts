import { describe, expect, it } from "vite-plus/test";

import { getRouter } from "./router";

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
