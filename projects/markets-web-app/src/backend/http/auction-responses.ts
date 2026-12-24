import type BigNumber from "bignumber.js";

import type { AuctionImportPreview } from "../../shared/contracts/auction-imports.ts";
import type { AuctionDetail, AuctionSummary, Bid } from "../../shared/contracts/auctions.ts";
import { normalizeAmount } from "../../shared/utils/amount.ts";
import type { getAuction } from "../usecases/get-auction.ts";
import type * as view from "../usecases/ports/auction-view-repository.ts";
import type { previewAuctionImport } from "../usecases/preview-auction-import.ts";

/**
 * オークションのユースケースの出力を、APIの応答の形に変える。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#一覧と詳細のapi
 */

/** 一覧の1件。出品履歴と入札履歴でも使う。 */
export function toAuctionSummary({
  startsAt,
  endsAt,
  currentPrice,
  ...summary
}: view.AuctionSummary): AuctionSummary {
  return {
    ...summary,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    currentPrice: normalizeAmount(currentPrice),
  };
}

export function toAuctionDetail({
  startsAt,
  endsAt,
  packageTick,
  currentPrice,
  buyNowPrice,
  bidders,
  viewer,
  ...auction
}: Awaited<ReturnType<typeof getAuction>>): AuctionDetail {
  return {
    ...auction,
    startsAt: startsAt.toISOString(),
    endsAt: endsAt.toISOString(),
    packageTick: normalizeAmount(packageTick),
    currentPrice: normalizeAmount(currentPrice),
    buyNowPrice: normalizeNullable(buyNowPrice),
    bidders: bidders.map(({ priceTickCount, ...bidder }) => ({
      ...bidder,
      priceTickCount: normalizeAmount(priceTickCount),
    })),
    viewer: viewer && {
      ...viewer,
      autoBidMaxTickCount: normalizeNullable(viewer.autoBidMaxTickCount),
    },
  };
}

export function toBid({ priceTickCount, bidAt, ...bid }: view.BidHistoryItem): Bid {
  return { ...bid, priceTickCount: normalizeAmount(priceTickCount), bidAt: bidAt.toISOString() };
}

export function toAuctionImportPreview({
  validationHash,
  rows,
}: Awaited<ReturnType<typeof previewAuctionImport>>): AuctionImportPreview {
  return {
    validationHash,
    rows: rows.map(({ startsAt, endsAt, packageTick, ...row }) => ({
      ...row,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      packageTick: normalizeAmount(packageTick),
    })),
  };
}

// --------------------------------------------------

function normalizeNullable(value: BigNumber | null): string | null {
  return value && normalizeAmount(value);
}
