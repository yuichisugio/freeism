import type { ClaimRecord } from "./ports/claim-repository.ts";
import type { SettlementViewRepository } from "./ports/settlement-view-repository.ts";
import { getSettledTrade } from "./settlement-winners.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 落札証明が指す精算から、検証する人に見せる落札の内容を求める。
 * 利用者のIDは返さない。
 */
export async function getClaimDetail(
  dependencies: { settlementViews: SettlementViewRepository },
  claim: ClaimRecord | undefined,
  viewerUserId: string,
) {
  if (!claim) throw new UseCaseError("RESOURCE_NOT_FOUND");
  const { settlement, winner } = await getSettledTrade(dependencies, claim);
  return {
    claimId: claim.claimId,
    auctionId: settlement.auctionId,
    auctionTitle: settlement.auctionTitle,
    sellerName: settlement.seller.name,
    winnerName: winner.name,
    // 落札者のいる確定した精算は、引き落としの日時を持つ。
    debitedAt: settlement.debitedAt!,
    quantity: winner.quantity,
    isSeller: settlement.seller.userId === viewerUserId,
  };
}
