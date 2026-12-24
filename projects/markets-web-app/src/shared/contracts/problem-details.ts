import * as v from "valibot";

import { API_ERROR_CODES, INPUT_ERROR_CODES } from "./error-codes.ts";
import { decimalSchema } from "./values.ts";

/** 入力エラー1件。 */
export const inputErrorSchema = v.pipe(
  v.object({
    row: v.optional(
      v.pipe(v.number(), v.integer(), v.description("CSV row. The header is row 1.")),
    ),
    field: v.optional(v.string()),
    code: v.picklist(INPUT_ERROR_CODES),
    message: v.string(),
    packageTick: v.optional(decimalSchema),
  }),
  v.metadata({ ref: "InputError" }),
);

/**
 * 失敗の応答の本文。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export const problemDetailsSchema = v.pipe(
  v.object({
    type: v.pipe(v.string(), v.url()),
    title: v.string(),
    status: v.pipe(v.number(), v.integer()),
    code: v.picklist(API_ERROR_CODES),
    requestId: v.string(),
    detail: v.optional(v.string()),
    instance: v.optional(v.string()),
    errors: v.optional(v.array(inputErrorSchema)),
    auctionIds: v.optional(
      v.pipe(v.array(v.string()), v.description("Auctions that block the operation.")),
    ),
  }),
  v.metadata({ ref: "ProblemDetails" }),
);

export type InputError = v.InferOutput<typeof inputErrorSchema>;
export type ProblemDetails = v.InferOutput<typeof problemDetailsSchema>;
