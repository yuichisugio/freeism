import { describe, expect, it } from "vite-plus/test";

import {
  allocateQuantities,
  applyBidToRanking,
  calculateCurrentPriceTickCount,
  calculateMinimumPriceTickCount,
} from "./bid-ranking.ts";

/** 入札を作る。 */
function bid(userId: string, priceTickCount: string, quantity = 1) {
  return { userId, priceTickCount, quantity };
}

describe("applyBidToRanking", () => {
  it("仕様の例のとおり、届いた入札で順位を入れ替える", () => {
    const afterThreeBids = [bid("a", "0"), bid("b", "0"), bid("c", "0")].reduce<TestBid[]>(
      (ranking, newBid) => applyBidToRanking(ranking, newBid),
      [],
    );
    expect(userIds(afterThreeBids)).toEqual(["a", "b", "c"]);

    const afterD = applyBidToRanking(afterThreeBids, bid("d", "1"));
    expect(userIds(afterD)).toEqual(["d", "a", "b", "c"]);

    const afterC = applyBidToRanking(afterD, bid("c", "5"));
    expect(userIds(afterC)).toEqual(["c", "d", "a", "b"]);

    const afterB = applyBidToRanking(afterC, bid("b", "3"));
    expect(userIds(afterB)).toEqual(["c", "b", "d", "a"]);
  });

  it("額を大きさで比べる", () => {
    expect(userIds(applyBidToRanking([bid("a", "9")], bid("b", "10")))).toEqual(["b", "a"]);
  });

  it("同じ額と数量の入札が届いても、先に到達した順位を保つ", () => {
    const ranking = [bid("a", "5"), bid("b", "5")];
    expect(userIds(applyBidToRanking(ranking, bid("a", "5")))).toEqual(["a", "b"]);
  });

  it("同じ額で数量を変えると、同じ額の中で最後になる", () => {
    const ranking = [bid("a", "5"), bid("b", "5"), bid("c", "1")];
    expect(applyBidToRanking(ranking, bid("a", "5", 2))).toEqual([
      bid("b", "5"),
      bid("a", "5", 2),
      bid("c", "1"),
    ]);
  });
});

describe("allocateQuantities", () => {
  it("順位の高い人から希望数量を割り当て、最後の落札者だけ残りを受け取る", () => {
    const ranking = [bid("a", "9", 2), bid("b", "8", 3), bid("c", "7", 1)];
    expect(allocatedQuantities(ranking, 4)).toEqual([
      ["a", 2],
      ["b", 2],
      ["c", 0],
    ]);
  });

  it("販売数量が余れば、全員が希望数量を受け取る", () => {
    expect(allocatedQuantities([bid("a", "0", 2), bid("b", "0", 1)], 5)).toEqual([
      ["a", 2],
      ["b", 1],
    ]);
  });
});

describe("calculateCurrentPriceTickCount", () => {
  it("販売数量が埋まっていれば、最後の落札者の入札額になる", () => {
    expect(currentPrice([bid("c", "5"), bid("b", "3"), bid("d", "1"), bid("a", "0")], 3)).toBe("1");
  });

  it("最後の落札者の割当が一部だけでも、その人の入札額になる", () => {
    expect(currentPrice([bid("a", "9", 2), bid("b", "8", 3), bid("c", "7")], 4)).toBe("8");
  });

  it("販売数量が埋まっていなければ0になる", () => {
    expect(currentPrice([bid("a", "9", 2)], 3)).toBe("0");
    expect(currentPrice([], 3)).toBe("0");
  });

  it("即時購入の分を除いた販売数量が0なら、即決価格になる", () => {
    expect(currentPrice([bid("a", "9")], 0)).toBe("40");
  });
});

describe("calculateMinimumPriceTickCount", () => {
  it("販売数量が埋まっていれば、現在価格より1単位高い額になる", () => {
    const rankedBids = [bid("a", "0"), bid("b", "0"), bid("c", "0")];
    expect(minimumPrice(rankedBids, 3, "d")).toBe("1");
  });

  it("販売数量が埋まっていなければ0になる", () => {
    expect(minimumPrice([bid("a", "9"), bid("b", "8")], 3, "d")).toBe("0");
  });

  it("自分の現在の入札額のほうが高ければ、その額になる", () => {
    expect(minimumPrice([bid("a", "9"), bid("b", "3")], 2, "a")).toBe("9");
    expect(minimumPrice([bid("a", "9")], 2, "a")).toBe("9");
  });

  it("自分が最後の落札者なら、自分の入札額より1単位高い額になる", () => {
    expect(minimumPrice([bid("a", "9"), bid("b", "3")], 2, "b")).toBe("4");
  });
});

type TestBid = ReturnType<typeof bid>;

/** 順位の順の利用者IDにする。 */
function userIds(rankedBids: readonly TestBid[]) {
  return rankedBids.map(({ userId }) => userId);
}

/** 利用者IDと割当数量の組にする。 */
function allocatedQuantities(rankedBids: readonly TestBid[], remainingQuantity: number) {
  return allocateQuantities(rankedBids, remainingQuantity).map(({ bid, allocatedQuantity }) => [
    bid.userId,
    allocatedQuantity,
  ]);
}

/** 即決価格が刻み40個分のオークションの現在価格を求める。 */
function currentPrice(rankedBids: readonly TestBid[], remainingQuantity: number) {
  return calculateCurrentPriceTickCount({
    rankedBids,
    remainingQuantity,
    buyNowPriceTickCount: "40",
  }).toFixed();
}

/** 利用者が受理される最低の価格を求める。 */
function minimumPrice(rankedBids: readonly TestBid[], remainingQuantity: number, userId: string) {
  return calculateMinimumPriceTickCount({ rankedBids, remainingQuantity, userId }).toFixed();
}
