import * as v from "valibot";

import { decimalSchema } from "./decimal";
import { pageBodySchema } from "./success-body";

/**
 * 検索の対象の種類。
 */
export const SEARCH_ITEM_TYPES = ["USER", "EVALUATION_CRITERION", "POINT_PACKAGE"] as const;

/**
 * 検索結果の1件。
 * 利用者は公開で稼働中の項目とし、評価軸だけが持つ項目は評価軸以外で`null`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1search
 */
const searchResultItemSchema = v.object({
  type: v.picklist(SEARCH_ITEM_TYPES),
  id: v.string(),
  name: v.string(),
  isPublic: v.boolean(),
  status: v.picklist(["ACTIVE", "INACTIVE"]),
  editable: v.boolean(),
  description: v.nullable(v.string()),
  createdAt: v.string(),
  minimumUnit: v.nullable(decimalSchema),
  transferEnabled: v.nullable(v.boolean()),
  exchangeEnabled: v.nullable(v.boolean()),
  buyNowEnabled: v.nullable(v.boolean()),
  autoDistributionMode: v.nullable(v.picklist(["OWN_SHARE", "ADDITIONAL_ISSUANCE"])),
});

/**
 * 検索結果の1件の型。
 */
export type SearchResultItem = v.InferOutput<typeof searchResultItemSchema>;

/**
 * 検索の成功の本文。
 */
export const searchBodySchema = v.pipe(
  pageBodySchema(searchResultItemSchema),
  v.metadata({ ref: "SearchBody" }),
);

/**
 * 検索の成功の本文の型。
 */
export type SearchBody = v.InferOutput<typeof searchBodySchema>;
