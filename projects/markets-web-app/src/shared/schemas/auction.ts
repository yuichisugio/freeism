import * as v from "valibot";

import { boundedArray } from "../contracts/requests.ts";
import { normalizeAmount } from "../utils/amount.ts";
import { findMissingExtensionFields } from "../utils/extension-rule.ts";
import { amountSchema } from "./amount.ts";
import { timestampInputSchema } from "./timestamp.ts";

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

// --------------------------------------------------

/** 改行と制御文字を含まない文字列。 */
export const SINGLE_LINE_PATTERN = /^[^\p{Cc}\u2028\u2029]*$/u;

/** LFとタブ以外の制御文字を含まない文字列。 */
export const MULTI_LINE_PATTERN = /^(?:[\n\t]|\P{Cc})*$/u;

/** 1コードポイントは4バイト以下のため、文字数の上限で、480バイトの上限も満たす。 */
const titleSchema = v.pipe(
  v.string(),
  v.normalize("NFC"),
  v.trim(),
  v.minLength(1),
  v.maxCodePoints(120),
  v.regex(SINGLE_LINE_PATTERN),
);

/** 1コードポイントは4バイト以下のため、文字数の上限で、16,000バイトの上限も満たす。 */
const descriptionSchema = v.pipe(
  v.string(),
  v.transform((text) => text.replaceAll("\r\n", "\n")),
  v.normalize("NFC"),
  v.minLength(1),
  v.maxCodePoints(4_000),
  v.regex(MULTI_LINE_PATTERN),
);

/** 標準のURLパーサーで正規化する、外部参照URL。 */
const externalUrlSchema = v.pipe(
  v.string(),
  v.regex(SINGLE_LINE_PATTERN),
  v.check(isSafeHttpsUrl),
  v.transform((url) => new URL(url).href),
  v.maxBytes(2_048),
);

const externalUrlsSchema = boundedArray(externalUrlSchema, { maxLength: 5 });

/**
 * 1件の出品に並べられる、パッケージと評価軸それぞれの件数の上限。
 * 件数の2乗に比例する重複の検査を、大量の要素で行わないためである。
 */
const MAX_SELECTIONS = 100;

const pointPackagesSchema = v.pipe(
  boundedArray(v.object({ pointPackageId: v.string(), weight: weightSchema }), {
    maxLength: MAX_SELECTIONS,
  }),
  v.checkItems(
    ({ pointPackageId }, index, items) =>
      items.findIndex((item) => item.pointPackageId === pointPackageId) === index,
    "DUPLICATED",
  ),
);

const evaluationCriteriaSchema = v.pipe(
  boundedArray(v.object({ evaluationCriterionId: v.string(), weight: weightSchema }), {
    maxLength: MAX_SELECTIONS,
  }),
  v.checkItems(
    ({ evaluationCriterionId }, index, items) =>
      items.findIndex((item) => item.evaluationCriterionId === evaluationCriterionId) === index,
    "DUPLICATED",
  ),
);

/**
 * 出品の各項目の形と範囲。
 * 省いた項目の扱いは、作成と編集で異なるため、それぞれの定義で決める。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#設定項目
 */
export const auctionFieldSchemas = {
  title: titleSchema,
  description: descriptionSchema,
  externalUrls: externalUrlsSchema,
  pointsConnectionId: v.string(),
  pointPackages: pointPackagesSchema,
  evaluationCriteria: evaluationCriteriaSchema,
  quantity: auctionQuantitySchema,
  startsAt: timestampInputSchema,
  endsAt: timestampInputSchema,
  buyNowPrice: v.pipe(
    amountSchema,
    v.transform((price) => normalizeAmount(price)),
  ),
  extensionThresholdSeconds: extensionSecondsSchema,
  extensionDurationSeconds: extensionSecondsSchema,
  maxExtensions: maxExtensionsSchema,
};

/** 終了延長ルールの項目。値がそろっているかを、まとめて検査する。 */
const EXTENSION_RULE_PATHS = [
  ["extensionThresholdSeconds"],
  ["extensionDurationSeconds"],
  ["maxExtensions"],
] as const;

/**
 * 出品1件の入力。
 * フォームとCSVのどちらの出品にも使い、値のない任意の項目は、`null`か空の配列にそろえる。
 * サーバーの時刻・Pointsの情報・サーバー側の上限との照合は、ユースケースで行う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#出品api
 */
export const auctionInputSchema = v.pipe(
  v.object({
    ...auctionFieldSchemas,
    description: v.nullish(auctionFieldSchemas.description, null),
    externalUrls: v.nullish(auctionFieldSchemas.externalUrls, []),
    pointPackages: v.optional(auctionFieldSchemas.pointPackages, []),
    evaluationCriteria: v.optional(auctionFieldSchemas.evaluationCriteria, []),
    buyNowPrice: v.nullish(auctionFieldSchemas.buyNowPrice, null),
    extensionThresholdSeconds: v.nullish(auctionFieldSchemas.extensionThresholdSeconds, null),
    extensionDurationSeconds: v.nullish(auctionFieldSchemas.extensionDurationSeconds, null),
    maxExtensions: v.nullish(auctionFieldSchemas.maxExtensions, null),
  }),
  v.forward(
    v.partialCheck(
      [["pointPackages"], ["evaluationCriteria"]],
      ({ pointPackages, evaluationCriteria }) =>
        pointPackages.length + evaluationCriteria.length > 0,
      "REQUIRED",
    ),
    ["pointPackages"],
  ),
  v.forward(
    v.partialCheck(
      [["startsAt"], ["endsAt"]],
      ({ startsAt, endsAt }) => startsAt < endsAt,
      "INVALID_PERIOD",
    ),
    ["startsAt"],
  ),
  v.forward(
    v.partialCheck(
      EXTENSION_RULE_PATHS,
      (rule) => !findMissingExtensionFields(rule).includes("extensionThresholdSeconds"),
      "REQUIRED",
    ),
    ["extensionThresholdSeconds"],
  ),
  v.forward(
    v.partialCheck(
      EXTENSION_RULE_PATHS,
      (rule) => !findMissingExtensionFields(rule).includes("extensionDurationSeconds"),
      "REQUIRED",
    ),
    ["extensionDurationSeconds"],
  ),
  v.forward(
    v.partialCheck(
      EXTENSION_RULE_PATHS,
      (rule) => !findMissingExtensionFields(rule).includes("maxExtensions"),
      "REQUIRED",
    ),
    ["maxExtensions"],
  ),
);

// --------------------------------------------------

/** 利用者の情報とフラグメントを含まない、HTTPSのURLかを判定する。 */
function isSafeHttpsUrl(input: string): boolean {
  const url = URL.parse(input);
  return url?.protocol === "https:" && !url.username && !url.password && !url.href.includes("#");
}
