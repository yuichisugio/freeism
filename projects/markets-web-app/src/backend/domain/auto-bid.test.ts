import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { calculateAutoBids } from "./auto-bid.ts";

type Row = [userId: string, priceTickCount: number, quantity: number];

/** 並べた順に到達した入札と、並べた順に設定した上限から、自動入札で増える入札を求める。 */
function autoBids(
  remainingQuantity: number,
  rows: Row[],
  limits: [userId: string, autoBidMaxTickCount: number][],
  openingBid: Row | null = null,
) {
  return calculateAutoBids({
    bids: rows.map(([userId, priceTickCount, quantity], index) => ({
      userId,
      priceTickCount: new BigNumber(priceTickCount),
      quantity,
      reachedSequence: index + 1,
    })),
    autoBids: limits.map(([userId, autoBidMaxTickCount], index) => ({
      userId,
      autoBidMaxTickCount: new BigNumber(autoBidMaxTickCount),
      updatedAt: new Date(index + 1),
    })),
    remainingQuantity,
    openingBid: openingBid && {
      userId: openingBid[0],
      priceTickCount: new BigNumber(openingBid[1]),
      quantity: openingBid[2],
    },
  }).map((bid) => [
    bid.reachedSequence,
    bid.bidType,
    bid.userId,
    bid.priceTickCount.toNumber(),
    bid.quantity,
  ]);
}

describe("calculateAutoBids", () => {
  describe("仕様の到達額の例", () => {
    const manualBids: Row[] = [
      ["a", 100, 1],
      ["b", 101, 1],
    ];

    it("枠を取れない人は上限まで上がり、上限の高い人は同じ額へ先に到達して枠を取る", () => {
      expect(
        autoBids(
          3,
          [...manualBids, ["d", 0, 1]],
          [
            ["d", 50],
            ["e", 10],
          ],
          ["e", 1, 1],
        ),
      ).toEqual([
        [4, "AUTO", "d", 10, 1],
        [5, "AUTO", "e", 10, 1],
      ]);
    });

    it("基準の人がすでにその額で入札していれば、1単位高い額まで上がる", () => {
      expect(
        autoBids(
          3,
          [...manualBids, ["d", 0, 1], ["e", 10, 1]],
          [
            ["d", 50],
            ["e", 10],
          ],
        ),
      ).toEqual([[5, "AUTO", "d", 11, 1]]);
    });

    it("上限が同じなら2人とも上限の額になり、上限を先に設定した人が先に到達する", () => {
      expect(
        autoBids(
          3,
          [...manualBids, ["d", 0, 1], ["e", 0, 1]],
          [
            ["e", 10],
            ["d", 10],
          ],
        ),
      ).toEqual([
        [5, "AUTO", "e", 10, 1],
        [6, "AUTO", "d", 10, 1],
      ]);
    });

    it("手動の高い入札に枠を取られた自動入札は、上限まで上がる", () => {
      expect(
        autoBids(
          1,
          [
            ["d", 0, 1],
            ["f", 60, 1],
          ],
          [["d", 50]],
        ),
      ).toEqual([[3, "AUTO", "d", 50, 1]]);
    });
  });

  it("上限と同じ額の手動の入札には枠を譲り、上限を超えて上がらない", () => {
    expect(
      autoBids(
        1,
        [
          ["d", 0, 1],
          ["f", 50, 1],
        ],
        [["d", 50]],
      ),
    ).toEqual([[3, "AUTO", "d", 50, 1]]);
  });

  it("全員の希望数量が販売数量以内なら、額を上げない", () => {
    expect(
      autoBids(
        3,
        [
          ["a", 0, 2],
          ["b", 0, 1],
        ],
        [
          ["a", 50],
          ["b", 50],
        ],
      ),
    ).toEqual([]);
  });

  it("すでに基準の人より上の順位にいれば、額を上げない", () => {
    expect(
      autoBids(
        1,
        [
          ["d", 10, 1],
          ["e", 0, 1],
        ],
        [
          ["d", 50],
          ["e", 10],
        ],
      ),
    ).toEqual([[3, "AUTO", "e", 10, 1]]);
  });

  it("到達額が同じ基準の候補が複数いれば、先に到達した人を基準にする", () => {
    expect(
      autoBids(
        1,
        [
          ["g", 10, 1],
          ["h", 0, 1],
          ["d", 0, 1],
        ],
        [
          ["d", 50],
          ["h", 10],
        ],
      ),
    ).toEqual([
      [4, "AUTO", "h", 10, 1],
      [5, "AUTO", "d", 11, 1],
    ]);
  });

  it("一部だけ割り当てられる自動入札も、自分より上の人の基準になる", () => {
    expect(
      autoBids(
        3,
        [
          ["d", 0, 2],
          ["p", 0, 2],
          ["e", 1, 1],
        ],
        [
          ["d", 50],
          ["p", 40],
          ["e", 10],
        ],
      ),
    ).toEqual([
      [4, "AUTO", "d", 10, 2],
      [5, "AUTO", "p", 10, 2],
      [6, "AUTO", "e", 10, 1],
    ]);
  });

  it("ほかの人の上限が消えると、暫定の配分が変わった人の額が上がる", () => {
    expect(
      autoBids(
        3,
        [
          ["d", 10, 2],
          ["p", 10, 2],
          ["e", 10, 1],
        ],
        [
          ["p", 40],
          ["e", 10],
        ],
      ),
    ).toEqual([[4, "AUTO", "p", 11, 2]]);
  });

  it("即時購入で販売数量が減ると、減った後の数量で到達額を求める", () => {
    const rows: Row[] = [
      ["a", 0, 1],
      ["b", 0, 1],
    ];
    const limits: [string, number][] = [
      ["a", 20],
      ["b", 10],
    ];
    expect(autoBids(2, rows, limits)).toEqual([]);
    expect(autoBids(1, rows, limits)).toEqual([
      [3, "AUTO", "a", 10, 1],
      [4, "AUTO", "b", 10, 1],
    ]);
  });

  describe("上限だけの新しい入札", () => {
    it("最初の額から上がらなくても1件を記録する", () => {
      expect(autoBids(3, [["a", 100, 1]], [["d", 50]], ["d", 0, 1])).toEqual([
        [2, "AUTO", "d", 0, 1],
      ]);
      expect(autoBids(1, [], [["d", 50]], ["d", 0, 1])).toEqual([[1, "AUTO", "d", 0, 1]]);
    });

    it("数量を変えた人は、求めた到達額が最初の額より低ければ、最初の額を新しい数量で記録する", () => {
      expect(
        autoBids(
          2,
          [
            ["n", 20, 1],
            ["b", 5, 1],
          ],
          [["n", 30]],
          ["n", 20, 2],
        ),
      ).toEqual([[3, "AUTO", "n", 20, 2]]);
    });
  });
});
