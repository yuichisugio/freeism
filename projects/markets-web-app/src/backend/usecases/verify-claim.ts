import { getClaimDetail } from "./claim-detail.ts";
import type { ClaimRepository } from "./ports/claim-repository.ts";
import type { HashClaimToken } from "./ports/hash-claim-token.ts";
import type { SettlementViewRepository } from "./ports/settlement-view-repository.ts";

/**
 * 平文のトークンに一致する落札証明の内容を返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#トークンによる検証
 */
export async function verifyClaim(
  dependencies: {
    settlementViews: SettlementViewRepository;
    claims: ClaimRepository;
    hashClaimToken: HashClaimToken;
  },
  { token, viewerUserId }: { token: string; viewerUserId: string },
) {
  const claim = await dependencies.claims.findByTokenHash(dependencies.hashClaimToken(token));
  return getClaimDetail(dependencies, claim, viewerUserId);
}
