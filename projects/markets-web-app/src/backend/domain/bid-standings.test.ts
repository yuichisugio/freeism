import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { rankBidders } from "./bid-standings.ts";

/** 入札の行を、並べた順の到達順序で作る。 */
function bids(...rows: [userId: string, priceTickCount: number, quantity: number][]) {
  return rows.map(([userId, priceTickCount, quantity], index) => ({
    userId,
    priceTickCount: new BigNumber(priceTickCount),
    quantity,
    reachedSequence: index + 1,
  }));
}

/** 順位の順に、利用者ID・現在の入札額・希望数量を並べる。 */
function ranking(...rows: Parameters<typeof bids>) {
  return rankBidders(bids(...rows)).map(({ userId, priceTickCount, quantity }) => [
    userId,
    priceTickCount.toNumber(),
    quantity,
  ]);
}

describe("rankBidders", () => {
  it("同じ入札額なら先着順、違う入札額なら高い順に並べる", () => {
    expect(ranking(["a", 0, 1], ["b", 0, 1], ["c", 0, 1])).toEqual([
      ["a", 0, 1],
      ["b", 0, 1],
      ["c", 0, 1],
    ]);
    expect(
      ranking(["a", 0, 1], ["b", 0, 1], ["c", 0, 1], ["d", 1, 1], ["c", 5, 1], ["b", 3, 1]),
    ).toEqual([
      ["c", 5, 1],
      ["b", 3, 1],
      ["d", 1, 1],
      ["a", 0, 1],
    ]);
  });

  it("同じ額と数量で入札し直しても、初めて到達した時点で比べる", () => {
    expect(ranking(["a", 5, 1], ["b", 5, 1], ["a", 5, 1])).toEqual([
      ["a", 5, 1],
      ["b", 5, 1],
    ]);
  });

  it("数量を変えると、変えた後の数量で到達した時点で比べる", () => {
    expect(ranking(["a", 5, 1], ["b", 5, 1], ["a", 5, 2])).toEqual([
      ["b", 5, 1],
      ["a", 5, 2],
    ]);
  });
});
