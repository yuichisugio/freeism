/** @see ./api.ts */
import { describe, expect, it } from "vite-plus/test";

import { authorization, quotaResetAt } from "./api.ts";

describe("authorization", () => {
  it("トークンを、QiitaのAPIにだけ送る", () => {
    const headers = authorization("secret");
    expect(headers("https://qiita.com/api/v2/items?page=1")).toEqual({
      Authorization: "Bearer secret",
    });
    expect(headers("https://cdn.qiita.com/sitemap-https/sitemap.xml.gz")).toEqual({});
  });

  it("トークンがなければ、何も送らない", () => {
    expect(authorization(undefined)("https://qiita.com/api/v2/items")).toEqual({});
  });
});

describe("quotaResetAt", () => {
  const headers = (remaining: string) =>
    new Headers({ "Rate-Remaining": remaining, "Rate-Reset": "1798715332" });

  it("残りが0なら、回数が戻る時刻をミリ秒で返す", () => {
    expect(quotaResetAt(headers("0"))).toBe(1_798_715_332_000);
  });

  it("残りがあるか、ヘッダーのない応答なら、待たない", () => {
    expect(quotaResetAt(headers("1"))).toBeUndefined();
    expect(quotaResetAt(new Headers())).toBeUndefined();
  });
});
