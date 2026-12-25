import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { calculateWinners } from "./winners.ts";

type Row = [userId: string, priceTickCount: number, quantity: number];

/** 並べた順に到達した入札から、落札者のID・落札数量・1個当たりの落札価格を求める。 */
function winners(remainingQuantity: number, rows: Row[], excludedUserIds: string[] = []) {
  return calculateWinners({
    bids: rows.map(([userId, priceTickCount, quantity], index) => ({
      userId,
      priceTickCount: new BigNumber(priceTickCount),
      quantity,
      reachedSequence: index + 1,
    })),
    remainingQuantity,
    excludedUserIds,
  }).map((winner) => [winner.userId, winner.quantity, winner.priceTickCount.toNumber()]);
}

describe("calculateWinners", () => {
  it("需要が供給以下なら、正の入札があっても全員が0で落札する", () => {
    expect(
      winners(3, [
        ["a", 0, 1],
        ["b", 7, 2],
      ]),
    ).toEqual([
      ["b", 2, 0],
      ["a", 1, 0],
    ]);
  });

  it("ギリギリ落選者より先に到達した人は同じ額、後に到達した人は1単位を足した額を支払う", () => {
    expect(
      winners(3, [
        ["a", 0, 1],
        ["b", 0, 1],
        ["c", 0, 1],
        ["d", 1, 1],
      ]),
    ).toEqual([
      ["d", 1, 1],
      ["a", 1, 0],
      ["b", 1, 0],
    ]);
  });

  it("落選者より先に到達した後で額を上げた人は、落選者と同じ額で落札する", () => {
    expect(
      winners(1, [
        ["a", 5, 1],
        ["b", 5, 1],
        ["a", 10, 1],
      ]),
    ).toEqual([["a", 1, 5]]);
  });

  it("到達した時点は、ギリギリ落選者の額以上に初めて入札した時点で比べる", () => {
    expect(
      winners(3, [
        ["a", 0, 1],
        ["b", 0, 1],
        ["c", 0, 1],
        ["d", 1, 1],
        ["c", 5, 1],
        ["b", 3, 1],
      ]),
    ).toEqual([
      ["c", 1, 1],
      ["b", 1, 1],
      ["d", 1, 1],
    ]);
    expect(
      winners(1, [
        ["f", 60, 1],
        ["d", 50, 1],
      ]),
    ).toEqual([["f", 1, 50]]);
  });

  it("一部だけ割り当てられた落札者は、自身がギリギリ落選者として自分の入札額を支払う", () => {
    expect(
      winners(3, [
        ["a", 10, 2],
        ["b", 5, 2],
        ["c", 4, 1],
      ]),
    ).toEqual([
      ["a", 2, 5],
      ["b", 1, 5],
    ]);
    expect(
      winners(3, [
        ["b", 5, 2],
        ["a", 10, 2],
      ]),
    ).toEqual([
      ["a", 2, 6],
      ["b", 1, 5],
    ]);
  });

  it("同じ額の落選者が複数いれば、先に到達した人をギリギリ落選者にする", () => {
    expect(
      winners(1, [
        ["a", 10, 1],
        ["c", 10, 1],
        ["b", 10, 1],
        ["c", 15, 1],
      ]),
    ).toEqual([["c", 1, 11]]);
  });

  it("数量を変える前の入札は、先に到達した時点に数えない", () => {
    expect(
      winners(2, [
        ["a", 10, 1],
        ["b", 5, 1],
        ["a", 10, 2],
      ]),
    ).toEqual([["a", 2, 6]]);
  });

  describe("除外した入札者を外した再計算", () => {
    const rows: Row[] = [
      ["a", 10, 1],
      ["b", 20, 1],
      ["c", 30, 1],
    ];

    it("次点を繰り上げ、落札価格も求め直す", () => {
      expect(winners(1, rows)).toEqual([["c", 1, 21]]);
      expect(winners(1, rows, ["c"])).toEqual([["b", 1, 11]]);
      expect(winners(1, rows, ["c", "b"])).toEqual([["a", 1, 0]]);
    });

    it("一部だけ割り当てられていた落札者の数量も求め直す", () => {
      const partialRows: Row[] = [
        ["a", 10, 2],
        ["b", 5, 2],
      ];
      expect(winners(2, partialRows)).toEqual([["a", 2, 5]]);
      expect(winners(2, partialRows, ["a"])).toEqual([["b", 2, 0]]);
    });

    it("入札者全員を除外すると、落札者がいない", () => {
      expect(winners(1, rows, ["a", "b", "c"])).toEqual([]);
    });
  });

  it("入札がない場合と、即時購入で売り切れた場合は、落札者がいない", () => {
    expect(winners(1, [])).toEqual([]);
    expect(winners(0, [["a", 10, 1]])).toEqual([]);
  });
});
