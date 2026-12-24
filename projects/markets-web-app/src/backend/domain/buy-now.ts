import type BigNumber from "bignumber.js";

/** 精算の状態。`FAILED_RESTORED`は即時購入だけで使う。 */
export type SettlementStatus = "DEBITING" | "SETTLED" | "SETTLEMENT_FAILED" | "FAILED_RESTORED";

export type BuyNowRejection =
  | "BUY_NOW_UNAVAILABLE"
  | "INVALID_QUANTITY"
  | "BUY_NOW_QUANTITY_UNAVAILABLE";

/** 販売数量から、即時購入で確保した数量と売れた数量を除いた残数量を求める。 */
export function calculateRemainingQuantity(
  auctionQuantity: number,
  buyNowSettlements: readonly { quantity: number; status: SettlementStatus }[],
): number {
  return buyNowSettlements
    .filter(({ status }) => status !== "FAILED_RESTORED")
    .reduce((remaining, { quantity }) => remaining - quantity, auctionQuantity);
}

/**
 * 指定した数量を即時購入できない理由を求める。
 * 購入できる場合は`null`を返す。
 *
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md 即時購入API
 */
export function findBuyNowRejection(
  auction: {
    quantity: number;
    remainingQuantity: number;
    buyNowPriceTickCount: BigNumber | null;
  },
  quantity: number,
): BuyNowRejection | null {
  if (!auction.buyNowPriceTickCount) return "BUY_NOW_UNAVAILABLE";
  if (quantity > auction.quantity) return "INVALID_QUANTITY";
  if (quantity > auction.remainingQuantity) return "BUY_NOW_QUANTITY_UNAVAILABLE";
  return null;
}
