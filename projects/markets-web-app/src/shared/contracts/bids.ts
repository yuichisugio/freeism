import * as v from "valibot";

import { priceTickCountSchema } from "../schemas/amount.ts";

/**
 * 入札と自動入札の設定。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#入札api
 */

/**
 * 手動の価格と自動入札の上限の、少なくとも一方を受け取る。
 * 販売数量の上限や現在価格との比較は、オークションの現在の状態で検証する。
 */
export const placeBidRequestSchema = v.pipe(
  v.object({
    pointsConnectionId: v.optional(v.string()),
    quantity: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    priceTickCount: v.optional(priceTickCountSchema),
    autoBidMaxTickCount: v.optional(priceTickCountSchema),
  }),
  v.forward(
    v.partialCheck(
      [["priceTickCount"], ["autoBidMaxTickCount"]],
      ({ priceTickCount, autoBidMaxTickCount }) =>
        priceTickCount !== undefined || autoBidMaxTickCount !== undefined,
      "REQUIRED",
    ),
    ["priceTickCount"],
  ),
);

/** 受理した入札。 */
export const acceptedBidSchema = v.object({
  version: v.pipe(v.number(), v.integer()),
  acceptedPriceTickCount: priceTickCountSchema,
  quantity: v.pipe(v.number(), v.integer()),
});

export type AcceptedBid = v.InferOutput<typeof acceptedBidSchema>;
