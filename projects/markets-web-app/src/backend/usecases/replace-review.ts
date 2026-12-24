import type { SettlementViewRepository } from "./ports/settlement-view-repository.ts";
import type { TradeReviewRepository } from "./ports/trade-review-repository.ts";
import { getSettledTrade } from "./settlement-winners.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 出品者から落札者へか、落札者から出品者への評価を保存する。
 * 評価する人と方向は、本人が取引のどちらの当事者かで決める。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#相互評価
 */
export async function replaceReview(
  dependencies: { settlementViews: SettlementViewRepository; tradeReviews: TradeReviewRepository },
  {
    settlementId,
    winnerUserId,
    viewerUserId,
    ...review
  }: {
    settlementId: string;
    winnerUserId: string;
    viewerUserId: string;
    rating: number;
    comment: string;
  },
) {
  const { settlement } = await getSettledTrade(dependencies, { settlementId, winnerUserId });
  const sellerUserId = settlement.seller.userId;
  if (viewerUserId !== sellerUserId && viewerUserId !== winnerUserId) {
    throw new UseCaseError("RESOURCE_NOT_FOUND");
  }
  const saved = await dependencies.tradeReviews.replace({
    settlementId,
    winnerUserId,
    reviewerUserId: viewerUserId,
    revieweeUserId: viewerUserId === sellerUserId ? winnerUserId : sellerUserId,
    ...review,
  });
  if (!saved) throw new UseCaseError("RESOURCE_NOT_FOUND");
  return saved;
}
