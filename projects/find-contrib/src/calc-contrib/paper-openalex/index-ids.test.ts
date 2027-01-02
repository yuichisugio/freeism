/** @see ./index-ids.ts */
import { describe, expect, it } from "vite-plus/test";

import { createBits, idsOf, indexBoth, mark, numberOf } from "./index-ids.ts";

describe("indexBoth", () => {
  it("両方に印のあるIDに、小さい順の番号を付け、番号からIDに戻せる", () => {
    const a = createBits(5000);
    const b = createBits(5000);
    for (const id of [3, 31, 32, 64, 4999]) mark(a, id, 0);
    for (const id of [31, 32, 63, 64, 4999]) mark(b, id, 0);
    const index = indexBoth(a, b);

    expect([...idsOf(index)]).toEqual([31, 32, 64, 4999]);
    expect([3, 31, 32, 63, 64, 4999, 900_000].map((id) => numberOf(index, id, 0))).toEqual([
      -1, 0, 1, -1, 2, 3, -1,
    ]);
  });

  it("32ビットを超えるIDを、下の桁が同じIDと区別する", () => {
    const bits = createBits(2 ** 32 + 100);
    mark(bits, 7, 1);

    const index = indexBoth(bits, bits);
    expect([...idsOf(index)]).toEqual([2 ** 32 + 7]);
    expect(numberOf(index, 7, 0)).toBe(-1);
    expect(numberOf(index, 7, 1)).toBe(0);
  });
});
