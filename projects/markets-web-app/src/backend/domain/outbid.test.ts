import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { findExhaustedAutoBidders, findOutbidUserIds } from "./outbid.ts";

type Row = [userId: string, priceTickCount: number, quantity: number];

function allocation(remainingQuantity: number, rows: Row[]) {
  return {
    remainingQuantity,
    rankedBids: rows.map(([userId, priceTickCount, quantity]) => ({
      userId,
      priceTickCount: new BigNumber(priceTickCount),
      quantity,
    })),
  };
}

describe("findOutbidUserIds", () => {
  it("割り当てがあった人のうち、割り当てがなくなった人だけを返す", () => {
    const before = allocation(3, [
      ["a", 0, 1],
      ["b", 0, 1],
      ["c", 0, 1],
      ["loser", 0, 1],
    ]);
    const after = allocation(3, [
      ["d", 1, 2],
      ["a", 0, 1],
      ["b", 0, 1],
      ["c", 0, 1],
      ["loser", 0, 1],
    ]);

    expect(findOutbidUserIds(before, after)).toEqual(["b", "c"]);
  });

  it("割り当ての一部だけが減った人は含めない", () => {
    const before = allocation(3, [["a", 0, 3]]);
    const after = allocation(3, [
      ["b", 1, 2],
      ["a", 0, 3],
    ]);

    expect(findOutbidUserIds(before, after)).toEqual([]);
  });

  it("即時購入で残数量が減って外れた人を返す", () => {
    const rows: Row[] = [
      ["a", 5, 1],
      ["b", 3, 1],
    ];

    expect(findOutbidUserIds(allocation(2, rows), allocation(1, rows))).toEqual(["b"]);
    expect(findOutbidUserIds(allocation(2, rows), allocation(0, rows))).toEqual(["a", "b"]);
  });
});

describe("findExhaustedAutoBidders", () => {
  it("外れた人のうち、上限が現在価格に1単位を足した額を下回る人だけを返す", () => {
    const autoBid = (userId: string, autoBidMaxTickCount: number) => ({
      userId,
      autoBidMaxTickCount: new BigNumber(autoBidMaxTickCount),
      updatedAt: new Date(0),
    });

    expect(
      findExhaustedAutoBidders({
        outbidUserIds: ["below", "equal", "above", "manual"],
        autoBids: [
          autoBid("below", 9),
          autoBid("equal", 10),
          autoBid("above", 11),
          autoBid("winner", 1),
        ],
        currentPriceTickCount: new BigNumber(10),
      }),
    ).toEqual(["below", "equal"]);
  });
});
