/** @see ./csv.ts */
import { describe, expect, it } from "vite-plus/test";

import { contribution } from "../common/testing.ts";
import { extensionsCsv } from "./csv.ts";
import type { ExtensionContribution } from "./evaluate.ts";

/** 拡張機能を1件作る。 */
const extension = (id: string, changes: Partial<ExtensionContribution>): ExtensionContribution => ({
  ...contribution({
    kind: "extension",
    service: "chrome-web-store",
    user: "frank",
    userId: "u1",
    url: `https://chromewebstore.google.com/detail/${id}`,
  }),
  name: `拡張${id}`,
  ratingAverage: null,
  ratingCount: 0,
  ...changes,
});

describe("extensionsCsv", () => {
  it("点の順に並べ、同じ点は同じ順位にする", () => {
    const csv = extensionsCsv([
      extension("a", { points: 10, count: 100 }),
      extension("b", { points: 72, count: 9000, ratingAverage: 4.4561, ratingCount: 10 }),
      extension("c", { points: 10, count: 100 }),
      extension("d", { points: 0, count: 0 }),
    ]);
    const url = "https://chromewebstore.google.com/detail";
    expect(csv).toBe(
      [
        "rank,name,points,users,rating_average,rating_count,author,url",
        `1,拡張b,72.0,9000,4.46,10,frank,${url}/b`,
        `2,拡張a,10.0,100,,0,frank,${url}/a`,
        `2,拡張c,10.0,100,,0,frank,${url}/c`,
        `4,拡張d,0.0,0,,0,frank,${url}/d`,
        "",
      ].join("\n"),
    );
  });

  it("名前を計算式として読まれないようにし、名前がなければIDにする", () => {
    const csv = extensionsCsv([
      extension("a", { name: "=1+1", user: "a, b" }),
      extension("b", { name: "", user: "" }),
    ]);
    const lines = csv.split("\n").slice(1, 3).sort();
    expect(lines[0]).toContain(`1,'=1+1,50.0,10,,0,"a, b",`);
    expect(lines[1]).toContain("1,b,50.0,10,,0,u1,");
  });
});
