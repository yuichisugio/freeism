/** @see ./score.ts */
import { describe, expect, it } from "vite-plus/test";

import { estimateUsers, servicePoints } from "./score.ts";

describe("servicePoints", () => {
  it.each([
    [0, 0],
    [10_000_000, 50],
    [100_000_000, 90.909091],
    [3_000_000_000, 99.667774],
  ])("%i人なら、%d点になる", (users, points) => {
    expect(servicePoints(users)).toBe(points);
  });
});

describe("estimateUsers", () => {
  it("幅が1つの順位なら、30億 × 順位^-0.8になる", () => {
    expect(estimateUsers([{ from: 1, to: 1 }])).toEqual([3_000_000_000]);
    expect(estimateUsers([{ from: 1000, to: 1000 }])).toEqual([11_943_215]);
  });

  it("幅の中のすべての順位の推定を平均する", () => {
    // 30億 × (1 + 2^-0.8) ÷ 2
    expect(estimateUsers([{ from: 1, to: 2 }])).toEqual([2_361_523_766]);
  });

  it("下の幅ほど、少なくなる", () => {
    const users = estimateUsers([
      { from: 1, to: 48 },
      { from: 49, to: 67 },
      { from: 68, to: 1_000_000 },
    ]);
    expect(users).toEqual(users.toSorted((a, b) => b - a));
  });
});
