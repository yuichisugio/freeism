import type { ReactNode } from "react";

import type { AuctionImportPreview } from "../../../shared/contracts/auction-imports.ts";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { listingMessages } from "../../i18n/messages/listing-messages.ts";
import { Amount } from "../amount.tsx";
import { DateTime } from "../date-time.tsx";
import { CriterionRatio } from "../identity-mark.tsx";
import { Notice } from "../notice.tsx";
import { SummaryList } from "../panel.tsx";
import { useDurationText } from "./duration.tsx";
import type { ListingFormValues, ValidAuction } from "./listing-form.ts";

/** 確認で示す、出品1件の内容。 */
type ReviewedAuction = Pick<
  AuctionImportPreview["rows"][number],
  | "title"
  | "quantity"
  | "startsAt"
  | "endsAt"
  | "buyNowPrice"
  | "extensionThresholdSeconds"
  | "extensionDurationSeconds"
  | "maxExtensions"
  | "hasDescription"
>;

/**
 * 送る前の確認の、出品1件の内容。
 * 開催期間に上限はないため、年を含む日時と長さを強調する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#設定項目
 */
export function AuctionReview({
  auction,
  points,
}: {
  auction: ReviewedAuction;
  /** 入札ポイントと名義の項目。 */
  points: { term: ReactNode; detail: ReactNode }[];
}) {
  const { fields, review } = useMessages(listingMessages);
  const writeDuration = useDurationText();
  const { extensionThresholdSeconds, extensionDurationSeconds, maxExtensions } = auction;
  return (
    <div className="grid grid-cols-1 gap-3">
      <div className="bg-default rounded-2xl px-4 py-3.5 font-semibold">
        <p>
          {review.start} <DateTime value={auction.startsAt} />
        </p>
        <p>
          {review.end} <DateTime value={auction.endsAt} />
        </p>
        <p className="text-[22px] font-bold">{writeDuration(auction.startsAt, auction.endsAt)}</p>
      </div>
      <SummaryList
        items={[
          { term: fields.title, detail: auction.title },
          { term: fields.quantity, detail: review.quantity(formatNumber(auction.quantity)) },
          ...points,
          {
            term: review.buyNowPrice,
            detail:
              auction.buyNowPrice === null ? review.none : <Amount value={auction.buyNowPrice} />,
          },
          {
            term: review.extension,
            detail:
              extensionThresholdSeconds === null
                ? review.none
                : review.extensionRule(
                    formatNumber(extensionThresholdSeconds),
                    // 終了延長の3つの項目は、必ずそろっている。
                    formatNumber(extensionDurationSeconds!),
                    formatNumber(maxExtensions!),
                  ),
          },
        ]}
      />
      {!auction.hasDescription && <Notice status="warning">{review.noDescription}</Notice>}
    </div>
  );
}

/** 開始した後は変えられないことの注意。確認の最後に1つだけ示す。 */
export function StartWarning() {
  return <Notice status="warning">{useMessages(listingMessages).review.irreversible}</Notice>;
}

/** 検証した後の入力を、確認で示す内容にする。 */
export function toReviewedAuction(auction: ValidAuction): ReviewedAuction {
  return {
    ...auction,
    startsAt: auction.startsAt.toISOString(),
    endsAt: auction.endsAt.toISOString(),
    hasDescription: auction.description !== null,
  };
}

/** 展開した評価軸の割合・公開のパッケージの名前・入札の単位を、確認の項目にする関数を使う。 */
export function usePointsSummary(): (
  auction: Pick<
    AuctionImportPreview["rows"][number],
    "components" | "packageNames" | "packageTick"
  >,
) => { term: ReactNode; detail: ReactNode }[] {
  const { bidUnit, review } = useMessages(listingMessages);
  return ({ components, packageNames, packageTick }) => [
    { term: review.ratio, detail: <CriterionRatio criteria={components} /> },
    ...(packageNames.length > 0
      ? [
          {
            term: review.packages,
            detail: (
              <ul>
                {packageNames.map((name, index) => (
                  <li key={index}>{name}</li>
                ))}
              </ul>
            ),
          },
        ]
      : []),
    { term: bidUnit, detail: <Amount value={packageTick} /> },
  ];
}

/**
 * 選んだパッケージと評価軸の、名前・ID・重み。
 * 非公開のものは、公開した後の画面と同じく、IDだけを示す。
 */
export function ChosenPoints({
  auction,
  values,
}: {
  auction: ValidAuction;
  values: ListingFormValues["auctions"][number];
}) {
  const choices = [
    ...values.pointPackages.map(({ item }, index) => ({
      item,
      weight: auction.pointPackages[index]!.weight,
    })),
    ...values.evaluationCriteria.map(({ item }, index) => ({
      item,
      weight: auction.evaluationCriteria[index]!.weight,
    })),
  ];
  return (
    <ul>
      {choices.map(({ item, weight }) => (
        <li key={item.id}>
          {item.isPublic && <bdi>{item.name}</bdi>} <code>{item.id}</code>
          {choices.length > 1 && <span className="tabular-nums"> {formatNumber(weight)}</span>}
        </li>
      ))}
    </ul>
  );
}
