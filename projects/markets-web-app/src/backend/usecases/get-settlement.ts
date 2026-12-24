import { decideSettlementAccess, findRejectionReason } from "../domain/settlement-access.ts";
import type { SettlementViewRepository } from "./ports/settlement-view-repository.ts";
import { listSettlementWinners } from "./settlement-winners.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 精算の状態と、閲覧者に見せてよい落札者・必要額・評価を返す。
 * 当事者でない閲覧者には、存在しない精算と同じ失敗を返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#精算の画面とapi
 */
export async function getSettlement(
  dependencies: { settlementViews: SettlementViewRepository },
  { settlementId, viewerUserId }: { settlementId: string; viewerUserId: string },
) {
  const { settlementViews } = dependencies;
  const settlement = await settlementViews.find(settlementId);
  if (!settlement) throw new UseCaseError("RESOURCE_NOT_FOUND");
  const { auctionId, auctionTitle, status, debitedAt, seller, purchase } = settlement;

  const { canView, visibleWinners } = decideSettlementAccess({
    settlement: {
      status,
      sellerUserId: seller.userId,
      buyerUserId: purchase && purchase.buyer.userId,
    },
    winners: await listSettlementWinners(dependencies, settlement),
    viewerUserId,
  });
  if (!canView) throw new UseCaseError("RESOURCE_NOT_FOUND");

  // 評価を付けられるのは、確定した精算だけである。
  const reviews = status === "SETTLED" ? await settlementViews.listReviews(settlementId) : [];
  const reviewsByWinner = Map.groupBy(reviews, ({ winnerUserId }) => winnerUserId);
  const criterionNames = new Map(
    settlement.pointPackageComponents.map(({ evaluationCriterionId, publicName }) => [
      evaluationCriterionId,
      publicName,
    ]),
  );
  return {
    settlementId,
    auctionId,
    auctionTitle,
    isBuyNow: purchase !== null,
    status,
    debitedAt,
    seller,
    winners: visibleWinners.map(({ components, ...winner }) => {
      const tradeReviews = reviewsByWinner.get(winner.userId) ?? [];
      return {
        ...winner,
        components: components.map((component) => ({
          ...component,
          name: criterionNames.get(component.evaluationCriterionId) ?? null,
        })),
        review: tradeReviews.find(({ reviewerUserId }) => reviewerUserId === viewerUserId) ?? null,
        receivedReview:
          tradeReviews.find(({ reviewerUserId }) => reviewerUserId !== viewerUserId) ?? null,
      };
    }),
    myRejectionReason: findRejectionReason(settlement, viewerUserId),
  };
}
