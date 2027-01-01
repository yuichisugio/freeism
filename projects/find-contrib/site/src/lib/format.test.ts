import { describe, expect, it } from "vite-plus/test";

import { formatNumber, roundPoints } from "./format.ts";

describe("点の丸め方", () => {
  it.each([
    [1234.6, 1235],
    [12.346, 12.35],
    [0.00123, 0.0012],
    [0, 0],
  ])("%sを%sにし、マイナスの点も同じ細かさにする", (points, rounded) => {
    expect(roundPoints(points)).toBe(rounded);
    expect(roundPoints(-points)).toBeCloseTo(-rounded, 2);
  });
});

it("0.01より0に近い数は、0に見えないようにする", () => {
  expect([0.00123, -0.00123, 0, 1234.567].map(formatNumber)).toEqual([
    "0.0012",
    "-0.0012",
    "0",
    "1,234.57",
  ]);
});
