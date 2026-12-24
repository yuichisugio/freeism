import * as v from "valibot";

import { auctionDetailSchema } from "./auctions.ts";

/**
 * CSV出品の検証と確定。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csv出品
 */

/** CSVファイルの容量の上限（5MiB）。 */
const MAX_CSV_FILE_BYTES = 5_242_880;

export const previewAuctionImportRequestSchema = v.object({
  file: v.pipe(v.file(), v.maxSize(MAX_CSV_FILE_BYTES)),
});

export const importAuctionsRequestSchema = v.object({
  ...previewAuctionImportRequestSchema.entries,
  validationHash: v.pipe(
    v.string(),
    v.description("The validationHash of the preview that the user confirmed."),
  ),
});

/** プレビューの1行。オークションの詳細と同じ項目は、同じ定義を使う。 */
const auctionImportRowSchema = v.object({
  row: v.pipe(v.number(), v.integer(), v.description("CSV row. The header is row 1.")),
  hasDescription: v.boolean(),
  pointsConnectionId: v.string(),
  ...v.pick(auctionDetailSchema, [
    "title",
    "quantity",
    "startsAt",
    "endsAt",
    "buyNowPrice",
    "extensionThresholdSeconds",
    "extensionDurationSeconds",
    "maxExtensions",
    "providerDisplayName",
    "packageNames",
    "components",
    "packageTick",
  ]).entries,
});

export const auctionImportPreviewSchema = v.object({
  validationHash: v.pipe(v.string(), v.description("Send this value to import the same file.")),
  rows: v.array(auctionImportRowSchema),
});

export type AuctionImportPreview = v.InferOutput<typeof auctionImportPreviewSchema>;
