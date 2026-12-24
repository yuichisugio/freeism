import * as v from "valibot";

/** 販売数量の上限。落札者全員分を1回の精算で処理できる値とする。 */
export const MAX_AUCTION_QUANTITY = 500;

/** 終了延長のしきい値と、1回の延長で延ばす長さの上限（秒）。 */
export const MAX_EXTENSION_SECONDS = 3_600;

/** 終了延長の回数に設定できる上限。 */
export const MAX_EXTENSIONS = 100;

const positiveIntegerSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(1));

/**
 * 入札と即時購入の希望数量。
 * オークションの販売数量との比較は、対象のオークションを読み込んだ後に行う。
 */
export const quantitySchema = positiveIntegerSchema;

/** 出品の販売数量。 */
export const auctionQuantitySchema = v.pipe(
  positiveIntegerSchema,
  v.maxValue(MAX_AUCTION_QUANTITY),
);

/** 出品者が入力する、パッケージと評価軸の割合の重み。 */
export const weightSchema = positiveIntegerSchema;

/** `extensionThresholdSeconds`と`extensionDurationSeconds`。 */
export const extensionSecondsSchema = v.pipe(
  positiveIntegerSchema,
  v.maxValue(MAX_EXTENSION_SECONDS),
);

/** `maxExtensions`。 */
export const maxExtensionsSchema = v.pipe(positiveIntegerSchema, v.maxValue(MAX_EXTENSIONS));
