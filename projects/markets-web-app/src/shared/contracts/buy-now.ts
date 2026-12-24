import * as v from "valibot";

/**
 * 即時購入。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#即時購入api
 */

/** 残数量との比較は、オークションの現在の状態で検証する。 */
export const buyAuctionRequestSchema = v.object({
  pointsConnectionId: v.optional(v.string()),
  quantity: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
});

/** 受け付けた即時購入。結果は精算の状態で確かめる。 */
export const acceptedPurchaseSchema = v.object({ settlementId: v.string() });

export type AcceptedPurchase = v.InferOutput<typeof acceptedPurchaseSchema>;
