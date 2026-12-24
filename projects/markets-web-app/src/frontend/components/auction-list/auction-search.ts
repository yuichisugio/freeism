import * as v from "valibot";

import {
  auctionSummarySchema,
  listAuctionsRequestSchema,
} from "../../../shared/contracts/auctions.ts";
import { amountSchema } from "../../../shared/schemas/amount.ts";
import { searchChoice, searchList, searchPage, searchText } from "../../search-params.ts";

const { q, evaluationCriterionIds } = listAuctionsRequestSchema.entries;

const dateSchema = v.pipe(v.string(), v.isoDate());
const searchDate = searchChoice(dateSchema);
const searchAmount = searchChoice(v.pipe(searchText, v.optional(amountSchema)));

/**
 * 一覧の検索条件の、URLのクエリ。
 * 日付は、見る人の現地の日付として扱う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 */
export const auctionSearchSchema = v.object({
  q: searchChoice(v.pipe(searchText, q)),
  status: searchList(auctionSummarySchema.entries.status),
  startsFrom: searchDate,
  startsTo: searchDate,
  endsFrom: searchDate,
  endsTo: searchDate,
  criterion: searchList(
    v.pipe(v.union([v.string(), v.number(), v.boolean()]), v.transform(String)),
  ),
  priceMin: searchAmount,
  priceMax: searchAmount,
  watched: searchChoice(v.literal(true)),
  page: searchPage,
});

export type AuctionSearch = v.InferOutput<typeof auctionSearchSchema>;

/** URLの条件を、一覧のAPIの要求にする。 */
export function toListRequest(search: AuctionSearch) {
  return {
    q: search.q,
    statuses: search.status,
    startsFrom: search.startsFrom && toStartOfDay(search.startsFrom),
    startsTo: search.startsTo && toEndOfDay(search.startsTo),
    endsFrom: search.endsFrom && toStartOfDay(search.endsFrom),
    endsTo: search.endsTo && toEndOfDay(search.endsTo),
    evaluationCriterionIds: search.criterion,
    currentPriceMin: search.priceMin,
    currentPriceMax: search.priceMax,
    watchedOnly: search.watched,
    page: search.page ?? 1,
  };
}

// --------------------------------------------------
// 検索条件の入力
// --------------------------------------------------

const blankAsUndefined = v.pipe(
  v.string(),
  v.trim(),
  v.transform((text) => text || undefined),
);

const dateInput = v.pipe(blankAsUndefined, v.optional(dateSchema));

/** 検索欄と絞り込みの入力を、URLの条件にする。 */
export const auctionFilterSchema = v.object({
  q: v.pipe(blankAsUndefined, q),
  startsFrom: dateInput,
  startsTo: dateInput,
  endsFrom: dateInput,
  endsTo: dateInput,
  priceMin: v.pipe(blankAsUndefined, v.optional(amountSchema)),
  priceMax: v.pipe(blankAsUndefined, v.optional(amountSchema)),
  criterion: v.pipe(
    v.string(),
    v.transform((text): unknown[] => text.split(/[\s,、]+/).filter(Boolean)),
    v.unwrap(evaluationCriterionIds),
    v.transform((ids) => (ids.length > 0 ? ids : undefined)),
  ),
  watched: v.pipe(
    v.boolean(),
    v.transform((isWatched) => isWatched || undefined),
  ),
});

export type AuctionFilterInput = v.InferInput<typeof auctionFilterSchema>;

/** URLの条件を、検索欄と絞り込みの入力に戻す。 */
export function toFilterInput(search: AuctionSearch): AuctionFilterInput {
  return {
    q: search.q ?? "",
    startsFrom: search.startsFrom ?? "",
    startsTo: search.startsTo ?? "",
    endsFrom: search.endsFrom ?? "",
    endsTo: search.endsTo ?? "",
    priceMin: search.priceMin ?? "",
    priceMax: search.priceMax ?? "",
    criterion: search.criterion?.join(", ") ?? "",
    watched: search.watched ?? false,
  };
}

// --------------------------------------------------

function toStartOfDay(date: string): string {
  return new Date(`${date}T00:00`).toISOString();
}

function toEndOfDay(date: string): string {
  return new Date(`${date}T23:59:59.999`).toISOString();
}
