import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { calculateRemainingQuantity, findBuyNowRejection } from "./buy-now.ts";

describe("calculateRemainingQuantity", () => {
  it("確保を戻した精算を除き、即時購入の数量を販売数量から除く", () => {
    expect(
      calculateRemainingQuantity(20, [
        { quantity: 1, status: "DEBITING" },
        { quantity: 2, status: "SETTLED" },
        { quantity: 4, status: "SETTLEMENT_FAILED" },
        { quantity: 8, status: "FAILED_RESTORED" },
      ]),
    ).toBe(13);
  });
});

describe("findBuyNowRejection", () => {
  const auction = {
    quantity: 5,
    remainingQuantity: 3,
    buyNowPriceTickCount: new BigNumber(40),
  };

  it("残数量までの購入を受け付ける", () => {
    expect(findBuyNowRejection(auction, 3)).toBeNull();
  });

  it("即決価格がないオークションの購入を拒否する", () => {
    expect(findBuyNowRejection({ ...auction, buyNowPriceTickCount: null }, 1)).toBe(
      "BUY_NOW_UNAVAILABLE",
    );
  });

  it("残数量が足りない購入と、販売数量を超える購入を区別して拒否する", () => {
    expect(findBuyNowRejection(auction, 4)).toBe("BUY_NOW_QUANTITY_UNAVAILABLE");
    expect(findBuyNowRejection(auction, 6)).toBe("INVALID_QUANTITY");
  });
});
