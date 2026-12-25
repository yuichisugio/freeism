import * as v from "valibot";

import { amountSchema, priceTickCountSchema } from "../schemas/amount.ts";
import { timestampInputSchema } from "../schemas/timestamp.ts";
import { boundedArray, pageRequestSchema } from "./requests.ts";
import { decimalSchema, timestampSchema } from "./values.ts";

/**
 * オークションの一覧・詳細・入札履歴。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#一覧と詳細のapi
 */

const AUCTION_STATUSES = ["SCHEDULED", "OPEN", "CLOSING", "CANCELLED"] as const;

/** 1回の検索で指定できる、評価軸の件数の上限。 */
const MAX_SEARCHED_CRITERIA = 100;

const auctionStatusSchema = v.picklist(AUCTION_STATUSES);

// --------------------------------------------------

/** 一覧の検索条件。空の配列は、条件を指定しない場合と同じに扱う。 */
export const listAuctionsRequestSchema = v.object({
  // 検索対象はNFCで保存しているため、検索語もそろえる。
  q: v.optional(
    v.pipe(v.string(), v.normalize("NFC"), v.trim(), v.minCodePoints(1), v.maxCodePoints(100)),
  ),
  statuses: v.optional(
    boundedArray(auctionStatusSchema, { maxLength: AUCTION_STATUSES.length }),
    [],
  ),
  startsFrom: v.optional(timestampInputSchema),
  startsTo: v.optional(timestampInputSchema),
  endsFrom: v.optional(timestampInputSchema),
  endsTo: v.optional(timestampInputSchema),
  evaluationCriterionIds: v.optional(
    boundedArray(v.string(), { maxLength: MAX_SEARCHED_CRITERIA }),
    [],
  ),
  currentPriceMin: v.optional(amountSchema),
  currentPriceMax: v.optional(amountSchema),
  watchedOnly: v.optional(v.boolean(), false),
  ...pageRequestSchema.entries,
});

// --------------------------------------------------

/** 出品者と入札者の、公開する項目。 */
const auctionUserSchema = v.object({ userId: v.string(), name: v.string() });

const auctionComponentSchema = v.object({
  evaluationCriterionId: v.string(),
  name: v.pipe(
    v.nullable(v.string()),
    v.description("Null if the evaluation criterion is not public."),
  ),
  weight: v.pipe(v.number(), v.integer()),
});

/** 一覧の1件。出品履歴と入札履歴でも同じ項目を返す。 */
export const auctionSummarySchema = v.object({
  auctionId: v.string(),
  title: v.string(),
  descriptionSummary: v.pipe(
    v.nullable(v.string()),
    v.description("The first 200 characters of the description."),
  ),
  seller: auctionUserSchema,
  status: auctionStatusSchema,
  startsAt: timestampSchema,
  endsAt: timestampSchema,
  quantity: v.pipe(v.number(), v.integer()),
  components: v.array(auctionComponentSchema),
  currentPrice: decimalSchema,
  hasBuyNowPrice: v.boolean(),
  isWatched: v.pipe(v.nullable(v.boolean()), v.description("Null if the user is not signed in.")),
});

export type AuctionSummary = v.InferOutput<typeof auctionSummarySchema>;

/** 入札履歴の1件。 */
export const bidAuctionSchema = v.object({
  ...auctionSummarySchema.entries,
  myBid: v.pipe(
    v.object({
      price: v.pipe(decimalSchema, v.description("Price per item.")),
      quantity: v.pipe(v.number(), v.integer()),
    }),
    v.description("The user's current bid."),
  ),
});

export type BidAuction = v.InferOutput<typeof bidAuctionSchema>;

export const auctionDetailSchema = v.object({
  auctionId: v.string(),
  title: v.string(),
  description: v.nullable(v.string()),
  externalUrls: v.array(v.string()),
  seller: auctionUserSchema,
  providerId: v.string(),
  providerDisplayName: v.string(),
  status: auctionStatusSchema,
  version: v.pipe(v.number(), v.integer()),
  startsAt: timestampSchema,
  endsAt: timestampSchema,
  extensionThresholdSeconds: v.nullable(v.pipe(v.number(), v.integer())),
  extensionDurationSeconds: v.nullable(v.pipe(v.number(), v.integer())),
  maxExtensions: v.nullable(v.pipe(v.number(), v.integer())),
  extensionCount: v.pipe(v.number(), v.integer()),
  packageNames: v.pipe(v.array(v.string()), v.description("Names of the public point packages.")),
  components: v.array(v.object({ ...auctionComponentSchema.entries, minimumUnit: decimalSchema })),
  packageTick: decimalSchema,
  currentPrice: decimalSchema,
  buyNowPrice: v.nullable(decimalSchema),
  quantity: v.pipe(v.number(), v.integer()),
  remainingQuantity: v.pipe(
    v.number(),
    v.integer(),
    v.description("Quantity left after buy-now purchases."),
  ),
  buyNowPending: v.boolean(),
  bidders: v.pipe(
    v.array(
      v.object({
        ...auctionUserSchema.entries,
        priceTickCount: priceTickCountSchema,
        quantity: v.pipe(v.number(), v.integer()),
      }),
    ),
    v.description("Current bid of every bidder, from the highest rank."),
  ),
  viewer: v.pipe(
    v.nullable(
      v.object({
        autoBidMaxTickCount: v.nullable(priceTickCountSchema),
        pointsConnectionId: v.pipe(
          v.nullable(v.string()),
          v.description("Points connection fixed to pay for this auction."),
        ),
        isWatched: v.boolean(),
      }),
    ),
    v.description("Only for the signed-in user. Null if the user is not signed in."),
  ),
});

export type AuctionDetail = v.InferOutput<typeof auctionDetailSchema>;

/** オークションの入札履歴の1件。 */
export const bidSchema = v.object({
  ...auctionUserSchema.entries,
  reachedSequence: v.pipe(v.number(), v.integer()),
  priceTickCount: priceTickCountSchema,
  quantity: v.pipe(v.number(), v.integer()),
  bidType: v.picklist(["MANUAL", "AUTO"]),
  bidAt: timestampSchema,
});

export type Bid = v.InferOutput<typeof bidSchema>;
