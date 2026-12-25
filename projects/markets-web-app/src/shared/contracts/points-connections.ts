import * as v from "valibot";

import { pageRequestSchema } from "./requests.ts";
import { decimalSchema, timestampSchema } from "./values.ts";

/**
 * 本人のPoints連携と、連携した名義で取得する残高・検索結果。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#連携と残高のapi
 */

export const pointsConnectionSchema = v.object({
  pointsConnectionId: v.string(),
  providerId: v.string(),
  providerDisplayName: v.string(),
  pointsUserId: v.string(),
  isActive: v.pipe(
    v.boolean(),
    v.description("False if the user must link the Points account again."),
  ),
});

export type PointsConnection = v.InferOutput<typeof pointsConnectionSchema>;

const pointsItemStatusSchema = v.picklist(["ACTIVE", "INACTIVE"]);

export const pointBalanceSchema = v.object({
  evaluationCriterionId: v.string(),
  name: v.string(),
  status: pointsItemStatusSchema,
  minimumUnit: decimalSchema,
  balance: decimalSchema,
});

export type PointBalance = v.InferOutput<typeof pointBalanceSchema>;

export const searchPointsItemsRequestSchema = v.object({
  q: v.optional(v.pipe(v.string(), v.trim(), v.maxCodePoints(100))),
  ...pageRequestSchema.entries,
});

/** パッケージか評価軸。種類が持たない項目は`null`とする。 */
export const pointsItemSchema = v.object({
  type: v.picklist(["POINT_PACKAGE", "EVALUATION_CRITERION"]),
  id: v.string(),
  name: v.string(),
  isPublic: v.boolean(),
  status: pointsItemStatusSchema,
  editable: v.boolean(),
  description: v.nullable(v.string()),
  createdAt: timestampSchema,
  minimumUnit: v.nullable(decimalSchema),
  transferEnabled: v.nullable(v.boolean()),
  exchangeEnabled: v.nullable(v.boolean()),
  buyNowEnabled: v.nullable(v.boolean()),
  autoDistributionMode: v.nullable(v.picklist(["OWN_SHARE", "ADDITIONAL_ISSUANCE"])),
});

export type PointsItem = v.InferOutput<typeof pointsItemSchema>;
