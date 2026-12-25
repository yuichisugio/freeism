import * as v from "valibot";

import { timestampSchema } from "./values.ts";

/**
 * 外部EC向けの落札証明の、発行・検証・詳細。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#トークンによる検証
 */

export const issueClaimRequestSchema = v.object({ settlementId: v.string() });

/** 証明コードは、貼り付けで前後に付いた空白を除いて照合する。 */
export const verifyClaimRequestSchema = v.object({
  token: v.pipe(v.string(), v.trim(), v.minLength(1)),
});

export const issuedClaimSchema = v.object({
  claimId: v.string(),
  token: v.pipe(
    v.string(),
    v.description("Claim token. It is returned only once and replaces the previous token."),
    v.examples(["clm_8fJ29xLmQp7vR4sAzK6TnY"]),
  ),
});

export type IssuedClaim = v.InferOutput<typeof issuedClaimSchema>;

export const claimSchema = v.object({
  claimId: v.string(),
  auctionId: v.string(),
  auctionTitle: v.string(),
  sellerName: v.string(),
  winnerName: v.string(),
  debitedAt: v.pipe(timestampSchema, v.description("When the points were debited.")),
  quantity: v.pipe(v.number(), v.integer()),
  isSeller: v.pipe(v.boolean(), v.description("Whether the user is the seller of this auction.")),
});

export type Claim = v.InferOutput<typeof claimSchema>;
