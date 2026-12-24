import * as v from "valibot";

import { decimalSchema, timestampSchema } from "./values.ts";

/**
 * 精算の状態と、確定した後の落札証明。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#精算の画面とapi
 */

const settlementUserSchema = v.object({ userId: v.string(), name: v.string() });

const reviewSchema = v.object({
  rating: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(5)),
  comment: v.string(),
});

const settlementWinnerSchema = v.object({
  ...settlementUserSchema.entries,
  quantity: v.pipe(v.number(), v.integer()),
  unitPrice: v.pipe(decimalSchema, v.description("Price per item.")),
  components: v.pipe(
    v.array(
      v.object({
        evaluationCriterionId: v.string(),
        name: v.pipe(
          v.nullable(v.string()),
          v.description("Null if the evaluation criterion is not public."),
        ),
        requiredAmount: decimalSchema,
      }),
    ),
    v.description("Points the winner pays for each evaluation criterion."),
  ),
  review: v.pipe(
    v.nullable(reviewSchema),
    v.description("Review the user gave in this trade. Null if not reviewed yet."),
  ),
  receivedReview: v.pipe(
    v.nullable(reviewSchema),
    v.description("Review the user received in this trade. Null if not reviewed yet."),
  ),
});

export const settlementSchema = v.object({
  settlementId: v.string(),
  auctionId: v.string(),
  auctionTitle: v.string(),
  isBuyNow: v.boolean(),
  status: v.picklist(["DEBITING", "SETTLED", "SETTLEMENT_FAILED", "FAILED_RESTORED"]),
  debitedAt: v.pipe(
    v.nullable(timestampSchema),
    v.description("When the points were debited. Null until the debit succeeds."),
  ),
  seller: settlementUserSchema,
  winners: v.pipe(
    v.array(settlementWinnerSchema),
    v.description(
      "Every winner for the seller of a settled auction, and only the user's own entry for a winner or buyer.",
    ),
  ),
  myRejectionReason: v.pipe(
    v.nullable(v.picklist(["INSUFFICIENT_BALANCE", "AUTHORIZATION_UNAVAILABLE"])),
    v.description("Why the user was removed from the winners. Null if not removed."),
  ),
});

export type Settlement = v.InferOutput<typeof settlementSchema>;
