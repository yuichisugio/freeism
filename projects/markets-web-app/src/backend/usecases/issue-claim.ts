import { customAlphabet } from "nanoid";

import type { ClaimRepository } from "./ports/claim-repository.ts";
import type { HashClaimToken } from "./ports/hash-claim-token.ts";
import type { SettlementViewRepository } from "./ports/settlement-view-repository.ts";
import { getSettledTrade } from "./settlement-winners.ts";

/** 英数字62種の22文字は約131ビットで、仕様の128ビット以上を満たす。 */
const generateRandomPart = customAlphabet(
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz",
  22,
);

/**
 * 本人の落札の証明を発行し、`claimId`と平文のトークンを返す。
 * 発行済みであれば、前のトークンを使えなくする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#トークンによる検証
 */
export async function issueClaim(
  dependencies: {
    settlementViews: SettlementViewRepository;
    claims: ClaimRepository;
    hashClaimToken: HashClaimToken;
  },
  { settlementId, viewerUserId }: { settlementId: string; viewerUserId: string },
) {
  await getSettledTrade(dependencies, { settlementId, winnerUserId: viewerUserId });
  const token = `clm_${generateRandomPart()}`;
  const claimId = await dependencies.claims.save({
    settlementId,
    winnerUserId: viewerUserId,
    tokenHash: dependencies.hashClaimToken(token),
  });
  return { claimId, token };
}
