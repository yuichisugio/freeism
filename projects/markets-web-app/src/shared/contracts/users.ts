import * as v from "valibot";

import { profileFieldSchemas } from "../schemas/profile.ts";
import { verifiedAccountSchema } from "./accounts-connections.ts";
import { timestampSchema } from "./values.ts";

/**
 * 公開プロフィール、受けた評価、退会と再開。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#プロフィールのapi
 */

/** 公開プロフィール。 */
export const userProfileSchema = v.object({
  userId: v.string(),
  name: v.string(),
  averageRating: v.pipe(
    v.nullable(v.number()),
    v.description("Rounded to one decimal place. Null if the user has no reviews."),
  ),
  reviewCount: v.pipe(v.number(), v.integer()),
  blackCount: v.pipe(
    v.number(),
    v.integer(),
    v.description("Auctions the user was removed from because of an insufficient balance."),
  ),
  verifiedAccounts: v.array(verifiedAccountSchema),
  externalAccounts: v.pipe(
    v.array(v.object({ service: v.string(), accountName: v.string() })),
    v.description("Declared by the user and not verified."),
  ),
});

/** 公開プロフィールの更新。送った項目だけを上書きする。 */
export const updateUserRequestSchema = v.object({
  name: v.optional(profileFieldSchemas.name),
  externalAccounts: v.optional(profileFieldSchemas.externalAccounts),
});

/** 受けた評価。 */
export const receivedReviewSchema = v.object({
  reviewer: v.object({ userId: v.string(), name: v.string() }),
  auctionId: v.string(),
  auctionTitle: v.string(),
  rating: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(5)),
  comment: v.string(),
  updatedAt: timestampSchema,
});

/** 退会と再開の結果。 */
export const accountStatusSchema = v.object({
  userId: v.string(),
  profileStatus: v.picklist(["ACTIVE", "CLOSED"]),
});

export type UserProfile = v.InferOutput<typeof userProfileSchema>;
export type ReceivedReview = v.InferOutput<typeof receivedReviewSchema>;
export type AccountStatus = v.InferOutput<typeof accountStatusSchema>;
