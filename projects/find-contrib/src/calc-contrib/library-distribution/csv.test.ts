/** @see ./csv.ts */
import { describe, expect, it } from "vite-plus/test";

import { distributionCsv } from "./csv.ts";

describe("distributionCsv", () => {
  it("点を小数第1位まで表示し、本体のweightとmanifestsは空欄にする", () => {
    const csv = distributionCsv([
      { rank: 1, name: "hono", points: 61.45, weight: null, manifests: null, url: "u" },
      { rank: 2, name: "a/a", points: 61.449, weight: 1.5, manifests: 2, url: "" },
    ]);

    expect(csv).toBe("rank,name,points,weight,manifests,url\n1,hono,61.5,,,u\n2,a/a,61.4,1.5,2,\n");
  });

  it("表計算ソフトが計算式として読む名前は、先頭に「'」を付ける", () => {
    const csv = distributionCsv([
      { rank: 1, name: "=cmd,1", points: 0, weight: 1, manifests: 1, url: "" },
    ]);

    expect(csv).toContain(`1,"'=cmd,1",0.0,1,1,\n`);
  });
});
