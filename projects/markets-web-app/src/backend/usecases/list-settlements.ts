import { calculatePackageTick } from "../domain/point-package-components.ts";
import { findRejectionReason } from "../domain/settlement-access.ts";
import type {
  SettlementRecord,
  SettlementViewRepository,
} from "./ports/settlement-view-repository.ts";
import { getSettlementAccess } from "./settlement-winners.ts";

/**
 * 本人が当事者になる精算を、作成日時の新しい順に返す。
 * 落札者・数量・落札価格は、本人に見せてよい分だけを入れる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#決済履歴
 */
export async function listSettlements(
  dependencies: { settlementViews: SettlementViewRepository },
  { viewerUserId, page }: { viewerUserId: string; page: number },
) {
  const { items, ...pageInfo } = await dependencies.settlementViews.listByParticipant(
    viewerUserId,
    page,
  );
  return {
    ...pageInfo,
    items: await Promise.all(
      items.map((settlement) => summarizeSettlement(dependencies, settlement, viewerUserId)),
    ),
  };
}

// --------------------------------------------------

async function summarizeSettlement(
  dependencies: { settlementViews: SettlementViewRepository },
  settlement: SettlementRecord,
  viewerUserId: string,
) {
  const { settlementId, auctionId, auctionTitle, status, debitedAt, seller } = settlement;
  const { canView, visibleWinners } = await getSettlementAccess(
    dependencies,
    settlement,
    viewerUserId,
  );
  const isSettled = status === "SETTLED";
  return {
    settlementId,
    auctionId,
    auctionTitle,
    isBuyNow: settlement.purchase !== null,
    status,
    debitedAt,
    seller,
    myRejectionReason: findRejectionReason(settlement, viewerUserId),
    components: settlement.pointPackageComponents.map(
      ({ evaluationCriterionId, publicName, weight, minimumUnit }) => ({
        evaluationCriterionId,
        name: publicName,
        weight,
        minimumUnit,
      }),
    ),
    packageTick: calculatePackageTick(settlement.pointPackageComponents),
    isWinner: isSettled && viewerUserId !== seller.userId ? visibleWinners.length > 0 : null,
    winners: isSettled
      ? visibleWinners.map(({ userId, name, quantity, unitPrice }) => ({
          userId,
          name,
          quantity,
          unitPrice,
        }))
      : [],
    canViewSettlement: canView,
  };
}
