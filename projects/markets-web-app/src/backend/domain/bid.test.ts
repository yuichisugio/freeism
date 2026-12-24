import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { findBidRejection, placeBid } from "./bid.ts";
import { calculateWinners } from "./winners.ts";

type Row = [userId: string, priceTickCount: number, quantity: number];

/** 入札の行を、並べた順の到達順序で作る。 */
function toBids(rows: Row[]) {
  return rows.map(([userId, priceTickCount, quantity], index) => ({
    userId,
    priceTickCount: new BigNumber(priceTickCount),
    quantity,
    reachedSequence: index + 1,
  }));
}

/** 並べた順に設定した上限を作る。 */
function toAutoBids(limits: [userId: string, autoBidMaxTickCount: number][]) {
  return limits.map(([userId, autoBidMaxTickCount], index) => ({
    userId,
    autoBidMaxTickCount: new BigNumber(autoBidMaxTickCount),
    updatedAt: new Date(index + 1),
  }));
}

describe("findBidRejection", () => {
  // 販売数量は5個で、即時購入で2個が売れ、aとbの入札で残りの3個が埋まっている。
  const auction = { quantity: 5, remainingQuantity: 3, packageTick: new BigNumber("0.5") };
  const bids = toBids([
    ["a", 9, 2],
    ["b", 4, 1],
  ]);

  /** 入札を拒否する理由を求める。 */
  function rejection(
    userId: string,
    quantity: number,
    priceTickCount: string | null,
    autoBidMaxTickCount: string | null = null,
    currentAutoBidMaxTickCount: string | null = null,
  ) {
    return findBidRejection({
      auction,
      bids,
      currentAutoBidMaxTickCount:
        currentAutoBidMaxTickCount === null ? null : new BigNumber(currentAutoBidMaxTickCount),
      order: {
        userId,
        quantity,
        priceTickCount: priceTickCount === null ? null : new BigNumber(priceTickCount),
        autoBidMaxTickCount:
          autoBidMaxTickCount === null ? null : new BigNumber(autoBidMaxTickCount),
      },
    });
  }

  it("受理の条件を満たす入札を受理する", () => {
    expect(rejection("c", 1, "5")).toBeNull();
    expect(rejection("c", 5, "5", "5")).toBeNull();
    expect(rejection("c", 1, null, "5")).toBeNull();
    expect(rejection("a", 2, "9")).toBeNull();
    expect(rejection("a", 3, null, "9")).toBeNull();
  });

  it("販売数量を超える数量と、自分の現在の入札を下回る数量を拒否する", () => {
    expect(rejection("c", 6, "5")).toBe("INVALID_QUANTITY");
    expect(rejection("a", 1, "9")).toBe("INVALID_QUANTITY");
  });

  it("現在価格を上回らない価格と、自分の現在の入札を下回る価格を拒否する", () => {
    expect(rejection("c", 1, "4")).toBe("BID_TOO_LOW");
    expect(rejection("b", 1, "4")).toBe("BID_TOO_LOW");
    expect(rejection("a", 2, "8")).toBe("BID_TOO_LOW");
  });

  it("手動の価格か受理できる最低の価格を下回る上限を拒否する", () => {
    expect(rejection("c", 1, "8", "7")).toBe("INVALID_PRICE_TICK");
    expect(rejection("c", 1, null, "4")).toBe("INVALID_PRICE_TICK");
    expect(rejection("a", 2, null, "8")).toBe("INVALID_PRICE_TICK");
  });

  it("数量を掛けたポイント額の整数部が30桁を超える価格と上限を拒否する", () => {
    // 刻みが0.5のため、2 * 10の30乗個分が、1個で整数部31桁の最小の額になる。
    const tooHigh = `2${"0".repeat(30)}`;
    const highest = `1${"9".repeat(30)}`;
    expect(rejection("c", 1, highest)).toBeNull();
    expect(rejection("c", 2, highest)).toBe("INVALID_PRICE_TICK");
    expect(rejection("c", 1, tooHigh)).toBe("INVALID_PRICE_TICK");
    expect(rejection("c", 1, "5", tooHigh)).toBe("INVALID_PRICE_TICK");
  });

  it("上限を送らずに数量を増やすときは、設定済みの上限のポイント額も確かめる", () => {
    const highest = `1${"9".repeat(30)}`;
    expect(rejection("a", 3, "9", null, highest)).toBe("INVALID_PRICE_TICK");
    expect(rejection("a", 3, "9", "10", highest)).toBeNull();
  });
});

describe("placeBid", () => {
  /** 入札を受理し、増えた入札と本人の現在の入札額を求める。 */
  function place(
    remainingQuantity: number,
    rows: Row[],
    limits: Parameters<typeof toAutoBids>[0],
    [userId, priceTickCount, quantity]: [string, number | null, number],
  ) {
    const { newBids, acceptedPriceTickCount } = placeBid({
      bids: toBids(rows),
      autoBids: toAutoBids(limits),
      remainingQuantity,
      order: {
        userId,
        quantity,
        priceTickCount: priceTickCount === null ? null : new BigNumber(priceTickCount),
      },
    });
    return {
      newBids: newBids.map((bid) => [
        bid.reachedSequence,
        bid.bidType,
        bid.userId,
        bid.priceTickCount.toNumber(),
        bid.quantity,
      ]),
      acceptedPriceTickCount: acceptedPriceTickCount.toNumber(),
    };
  }

  it("最初の手動入札を1件として記録する", () => {
    expect(place(1, [], [], ["a", 0, 1])).toEqual({
      newBids: [[1, "MANUAL", "a", 0, 1]],
      acceptedPriceTickCount: 0,
    });
  });

  it("手動の価格を先に記録し、その後に自動の増額を記録する", () => {
    expect(place(1, [["d", 0, 1]], [["d", 50]], ["f", 60, 1])).toEqual({
      newBids: [
        [2, "MANUAL", "f", 60, 1],
        [3, "AUTO", "d", 50, 1],
      ],
      acceptedPriceTickCount: 60,
    });
  });

  it("手動の価格と上限を両方送ると、手動の価格の後に本人の額も上がる", () => {
    expect(
      place(
        1,
        [["d", 0, 1]],
        [
          ["d", 50],
          ["f", 60],
        ],
        ["f", 15, 1],
      ),
    ).toEqual({
      newBids: [
        [2, "MANUAL", "f", 15, 1],
        [3, "AUTO", "f", 50, 1],
        [4, "AUTO", "d", 50, 1],
      ],
      acceptedPriceTickCount: 50,
    });
  });

  it("上限だけで新しく入札すると、枠が埋まっていなければ0から始める", () => {
    expect(place(2, [["a", 7, 1]], [["d", 50]], ["d", null, 1])).toEqual({
      newBids: [[2, "AUTO", "d", 0, 1]],
      acceptedPriceTickCount: 0,
    });
  });

  it("上限だけで新しく入札すると、枠が埋まっていれば現在価格に1単位を足した額から始める", () => {
    expect(place(1, [["a", 7, 1]], [["d", 50]], ["d", null, 1])).toEqual({
      newBids: [[2, "AUTO", "d", 8, 1]],
      acceptedPriceTickCount: 8,
    });
  });

  it("数量を変えて上限だけを送ると、自分の現在の入札額を下回らない額で新しく入札する", () => {
    expect(place(3, [["a", 7, 1]], [["a", 50]], ["a", null, 2])).toEqual({
      newBids: [[2, "AUTO", "a", 7, 2]],
      acceptedPriceTickCount: 7,
    });
  });

  it("数量を変えずに上限だけを送ると、額が上がるときだけ新しい入札を作る", () => {
    const rows: Row[] = [
      ["a", 5, 1],
      ["b", 10, 1],
    ];
    expect(place(1, rows, [["b", 50]], ["b", null, 1])).toEqual({
      newBids: [],
      acceptedPriceTickCount: 10,
    });
    expect(place(1, rows, [["a", 50]], ["a", null, 1])).toEqual({
      newBids: [[3, "AUTO", "a", 11, 1]],
      acceptedPriceTickCount: 11,
    });
  });

  it("上限50の自動入札に手動で60を入札した人は、50で落札する", () => {
    const bids = toBids([["d", 0, 1]]);
    const { newBids } = placeBid({
      bids,
      autoBids: toAutoBids([["d", 50]]),
      remainingQuantity: 1,
      order: { userId: "f", quantity: 1, priceTickCount: new BigNumber(60) },
    });
    const winners = calculateWinners({
      bids: [...bids, ...newBids],
      remainingQuantity: 1,
      excludedUserIds: [],
    });
    expect(
      winners.map(({ userId, priceTickCount }) => [userId, priceTickCount.toNumber()]),
    ).toEqual([["f", 50]]);
  });
});
