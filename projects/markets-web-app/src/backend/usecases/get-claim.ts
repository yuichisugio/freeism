import { getClaimDetail } from "./claim-detail.ts";
import type { ClaimRepository } from "./ports/claim-repository.ts";
import type { SettlementViewRepository } from "./ports/settlement-view-repository.ts";

/**
 * 検証を終えた落札証明の内容を、トークンを使わずに返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#トークンによる検証
 */
export async function getClaim(
  dependencies: { settlementViews: SettlementViewRepository; claims: ClaimRepository },
  { claimId, viewerUserId }: { claimId: string; viewerUserId: string },
) {
  return getClaimDetail(dependencies, await dependencies.claims.find(claimId), viewerUserId);
}
