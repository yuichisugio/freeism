import * as v from "valibot";

import { auctionDetailSchema, bidSchema } from "./auctions.ts";
import { timestampSchema } from "./values.ts";

/**
 * オークションの画面へWebSocketで届く、1件の変更。
 * 入札は、入札履歴の1件と同じ項目とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
 */
export const auctionEventSchema = v.strictObject({
  type: v.literal("AUCTION_UPDATED"),
  auctionId: v.string(),
  version: auctionDetailSchema.entries.version,
  occurredAt: timestampSchema,
  data: v.variant("eventType", [
    v.strictObject({
      eventType: v.literal("BID"),
      ...v.omit(bidSchema, ["bidAt"]).entries,
    }),
    v.strictObject({
      eventType: v.literal("STATUS_CHANGED"),
      ...v.pick(auctionDetailSchema, ["status"]).entries,
    }),
    v.strictObject({
      eventType: v.literal("EXTENDED"),
      ...v.pick(auctionDetailSchema, ["endsAt", "extensionCount"]).entries,
    }),
    v.strictObject({
      eventType: v.literal("QUANTITY_CHANGED"),
      ...v.pick(auctionDetailSchema, ["remainingQuantity", "buyNowPending"]).entries,
    }),
  ]),
});
