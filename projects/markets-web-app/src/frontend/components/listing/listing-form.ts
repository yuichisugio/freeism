import type { UseFormSetValue } from "react-hook-form";
import * as v from "valibot";

import { createAuctionsRequestSchema } from "../../../shared/contracts/auction-inputs.ts";
import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import type { PointsItem } from "../../../shared/contracts/points-connections.ts";
import { toPriceTickCount } from "../../../shared/utils/price.ts";

/**
 * 出品フォームと編集の画面の入力と、APIの要求への変換。
 * 項目の名前と並びをAPIの要求と同じにし、検証の誤りをそのまま入力欄に結び付ける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#出品api
 */

/** 選んだパッケージと、入力中の重み。 */
export interface PackageChoice {
  pointPackageId: string;
  weight: string;
  item: PointsItem;
}

/** 選んだ評価軸と、入力中の重み。 */
export interface CriterionChoice {
  evaluationCriterionId: string;
  weight: string;
  item: PointsItem;
}

/** 出品1件の入力。数と日時も、入力欄の文字列のまま持つ。 */
export interface AuctionInputValues {
  title: string;
  description: string;
  /** 1行に1つずつ書いたURL。 */
  externalUrls: string;
  pointPackages: PackageChoice[];
  evaluationCriteria: CriterionChoice[];
  quantity: string;
  startsAt: string;
  endsAt: string;
  buyNowPrice: string;
  extensionThresholdSeconds: string;
  extensionDurationSeconds: string;
  maxExtensions: string;
}

/** 出品フォームの入力。編集の画面では、出品を1件だけ持つ。 */
export interface ListingFormValues {
  pointsConnectionId: string;
  auctions: AuctionInputValues[];
}

type CreateAuctionsInput = v.InferInput<typeof createAuctionsRequestSchema>;

/** 検証した後の、出品1件の内容。 */
export type ValidAuction = v.InferOutput<typeof createAuctionsRequestSchema>["auctions"][number];

export const EMPTY_AUCTION: AuctionInputValues = {
  title: "",
  description: "",
  externalUrls: "",
  pointPackages: [],
  evaluationCriteria: [],
  quantity: "1",
  startsAt: "",
  endsAt: "",
  buyNowPrice: "",
  extensionThresholdSeconds: "",
  extensionDurationSeconds: "",
  maxExtensions: "",
};

/** 候補は名義ごとに異なるため、名義を選び直したら、選んだパッケージと評価軸をすべて外す。 */
export function clearPoints(setValue: UseFormSetValue<ListingFormValues>, index: number) {
  setValue(`auctions.${index}.pointPackages`, [], { shouldDirty: true });
  setValue(`auctions.${index}.evaluationCriteria`, [], { shouldDirty: true });
}

/**
 * フォームの入力をAPIの要求に変え、APIと同じ定義で検証する。
 * 入札ポイントを変えない編集では、保存済みの`packageTick`を渡し、即決価格がその倍数かも検証する。
 */
export function createListingSchema(savedPackageTick: string | null = null) {
  return v.pipe(
    // 入力欄の値の形はフォームが保証するため、変換した後の値だけを検証する。
    v.custom<ListingFormValues>(() => true),
    v.transform((values) => toRequestInput(values, savedPackageTick !== null)),
    createAuctionsRequestSchema,
    v.forward(
      v.check(
        ({ auctions: [auction] }) =>
          savedPackageTick === null ||
          auction!.buyNowPrice === null ||
          toPriceTickCount(auction!.buyNowPrice, savedPackageTick) !== null,
        "PRICE_NOT_MULTIPLE_OF_TICK",
      ),
      ["auctions", 0, "buyNowPrice"],
    ),
  );
}

// --------------------------------------------------
// 開始前の編集
// --------------------------------------------------

/** 保存済みの内容を、編集の入力にする。入札ポイントは、指定し直すまで空とする。 */
export function toInputValues(auction: AuctionDetail): AuctionInputValues {
  return {
    ...EMPTY_AUCTION,
    title: auction.title,
    description: auction.description ?? "",
    externalUrls: auction.externalUrls.join("\n"),
    quantity: String(auction.quantity),
    startsAt: toLocalInput(auction.startsAt),
    endsAt: toLocalInput(auction.endsAt),
    buyNowPrice: auction.buyNowPrice ?? "",
    extensionThresholdSeconds: String(auction.extensionThresholdSeconds ?? ""),
    extensionDurationSeconds: String(auction.extensionDurationSeconds ?? ""),
    maxExtensions: String(auction.maxExtensions ?? ""),
  };
}

const EDITABLE_FIELDS = [
  "title",
  "description",
  "externalUrls",
  "quantity",
  "startsAt",
  "endsAt",
  "buyNowPrice",
  "extensionThresholdSeconds",
  "extensionDurationSeconds",
  "maxExtensions",
] as const satisfies (keyof AuctionInputValues)[];

/** 入力を変えた項目だけを、検証した後の内容から取り出す。 */
export function pickChanges(
  valid: ValidAuction,
  values: AuctionInputValues,
  savedValues: AuctionInputValues,
): Partial<ValidAuction> {
  return Object.fromEntries(
    EDITABLE_FIELDS.filter((field) => values[field] !== savedValues[field]).map((field) => [
      field,
      valid[field],
    ]),
  );
}

// --------------------------------------------------

/** 空の入力は、必須の誤りにするため、そのまま渡す。 */
function toRequestInput(
  { pointsConnectionId, auctions }: ListingFormValues,
  keepsPoints: boolean,
): CreateAuctionsInput {
  return {
    auctions: auctions.map((auction) => {
      const isOnlyChoice = auction.pointPackages.length + auction.evaluationCriteria.length === 1;
      const toWeight = (weight: string) => (isOnlyChoice ? 1 : (toInteger(weight) as number));
      return {
        title: auction.title,
        description: auction.description.trim() ? auction.description : null,
        externalUrls: auction.externalUrls
          .split("\n")
          .map((url) => url.trim())
          .filter(Boolean),
        pointsConnectionId,
        pointPackages: auction.pointPackages.map(({ pointPackageId, weight }) => ({
          pointPackageId,
          weight: toWeight(weight),
        })),
        // 入札ポイントを変えない編集では、必須の検査のために仮の1件を渡し、APIへは送らない。
        evaluationCriteria: keepsPoints
          ? [{ evaluationCriterionId: "", weight: 1 }]
          : auction.evaluationCriteria.map(({ evaluationCriterionId, weight }) => ({
              evaluationCriterionId,
              weight: toWeight(weight),
            })),
        quantity: toInteger(auction.quantity) as number,
        startsAt: toTimestamp(auction.startsAt),
        endsAt: toTimestamp(auction.endsAt),
        buyNowPrice: auction.buyNowPrice.trim() || null,
        extensionThresholdSeconds: toOptionalInteger(auction.extensionThresholdSeconds),
        extensionDurationSeconds: toOptionalInteger(auction.extensionDurationSeconds),
        maxExtensions: toOptionalInteger(auction.maxExtensions),
      };
    }),
  };
}

/** 整数の書式でない入力は、種類の誤りにするため、文字列のまま返す。 */
function toInteger(input: string): number | string {
  const text = input.trim();
  return /^-?\d+$/.test(text) ? Number(text) : text;
}

function toOptionalInteger(input: string): number | null {
  return input.trim() === "" ? null : (toInteger(input) as number);
}

/** 現地の日時の入力を、UTCの日時にする。空と読めない日時は、入力の誤りにするため、そのまま返す。 */
function toTimestamp(input: string): string {
  const date = new Date(input);
  return Number.isNaN(date.getTime()) ? input : date.toISOString();
}

/** UTCの日時を、現地の日時の入力欄の値にする。秒は、0でないときだけ付ける。 */
function toLocalInput(timestamp: string): string {
  const date = new Date(timestamp);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 19).replace(/:00$/, "");
}
