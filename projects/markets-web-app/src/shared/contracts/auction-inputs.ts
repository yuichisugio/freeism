import * as v from "valibot";

import { auctionFieldSchemas, auctionInputSchema } from "../schemas/auction.ts";

/**
 * 出品の作成・編集・取消。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#出品api
 */

export const createAuctionsRequestSchema = v.object({
  auctions: v.pipe(v.array(auctionInputSchema), v.minLength(1)),
});

/**
 * 変更する項目だけを受け取る、編集の要求。
 * 任意の項目は、`null`で外す。
 * 入札ポイントを変える場合は、名義と、パッケージか評価軸を合わせて受け取る。
 * 変えない項目との組み合わせは、保存済みの値と合わせてユースケースで検証する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#設定項目の更新
 */
export const updateAuctionRequestSchema = v.pipe(
  v.object({
    ...v.partial(v.object(auctionFieldSchemas)).entries,
    expectedVersion: v.pipe(v.number(), v.safeInteger()),
    description: v.optional(v.nullable(auctionFieldSchemas.description)),
    externalUrls: v.optional(
      v.pipe(
        v.nullable(auctionFieldSchemas.externalUrls),
        v.transform((urls) => urls ?? []),
      ),
    ),
    buyNowPrice: v.optional(v.nullable(auctionFieldSchemas.buyNowPrice)),
    extensionThresholdSeconds: v.optional(
      v.nullable(auctionFieldSchemas.extensionThresholdSeconds),
    ),
    extensionDurationSeconds: v.optional(v.nullable(auctionFieldSchemas.extensionDurationSeconds)),
    maxExtensions: v.optional(v.nullable(auctionFieldSchemas.maxExtensions)),
  }),
  v.forward(
    v.partialCheck(
      [["pointsConnectionId"], ["pointPackages"], ["evaluationCriteria"]],
      ({ pointsConnectionId, pointPackages, evaluationCriteria }) =>
        pointsConnectionId !== undefined || (!pointPackages && !evaluationCriteria),
      "REQUIRED",
    ),
    ["pointsConnectionId"],
  ),
  v.forward(
    v.partialCheck(
      [["pointsConnectionId"], ["pointPackages"], ["evaluationCriteria"]],
      ({ pointsConnectionId, pointPackages = [], evaluationCriteria = [] }) =>
        pointsConnectionId === undefined || pointPackages.length + evaluationCriteria.length > 0,
      "REQUIRED",
    ),
    ["pointPackages"],
  ),
);

/** 作成・編集・取消をしたオークションの、現在の`version`。 */
export const auctionVersionSchema = v.object({
  auctionId: v.string(),
  version: v.pipe(v.number(), v.integer()),
});

export type AuctionVersion = v.InferOutput<typeof auctionVersionSchema>;
