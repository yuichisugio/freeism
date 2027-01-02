/** @see ./score.ts */
import { describe, expect, it } from "vite-plus/test";

import { REGISTRIES } from "../../infra/package-registry/api.ts";
import config from "./config.json" with { type: "json" };
import { libraryScore } from "./score.ts";

const npm = (downloads: number) => ({ downloads, baseline: 1_000_000 });

describe("libraryScore", () => {
  it("仕様の例のhonoは、122.9点になる", () => {
    const { usage, points } = libraryScore({
      packages: [npm(461_953_725), { downloads: 160_975, baseline: 100_000 }],
      stars: 33_777,
    });
    expect(usage).toBeCloseTo(463.6, 1);
    expect(points).toBeCloseTo(122.9, 1);
  });

  it("基準値と同じ使われ方とスター数は、それぞれ満点の半分になる", () => {
    expect(libraryScore({ packages: [npm(1_000_000)], stars: 10_000 })).toEqual({
      usage: 1,
      downloadPoints: 50,
      starPoints: 15,
      points: 65,
    });
  });

  it("パッケージがなければ、スター数だけで点を付ける", () => {
    expect(libraryScore({ packages: [], stars: 10_000 }).points).toBe(15);
  });

  it("ダウンロード数もスター数も0なら、0点になる", () => {
    expect(libraryScore({ packages: [npm(0)], stars: 0 }).points).toBe(0);
  });
});

describe("config.json", () => {
  it("取得できるすべての管理ツールに、基準値がある", () => {
    expect(Object.keys(config.downloads.baselines)).toEqual(Object.keys(REGISTRIES));
  });
});
