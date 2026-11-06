import type { DpopReplayStore, ResourceRequestInput } from "better-auth/oauth2";

import { type RejectedWinner, SETTLEMENT_SCOPE } from "../../domain/settlements/settlement";
import type { BatchedDpopReplayStore } from "../../infrastructure/auth/batched-dpop-replay-store";
import {
  InvalidAccessTokenError,
  type VerifiedAccessToken,
  verifyPointsAccessToken,
} from "../../infrastructure/auth/oauth-access-token";
import { ProblemError } from "../problem-details";

/**
 * 一括精算の本文で受け取る、落札者1人分のAccess TokenとDPoP proof。
 */
export interface WinnerCredential {
  accessToken: string;
  dpopProof: string;
}

/**
 * 全落札者のAccess TokenとDPoP proofを、標準の`verifyAccessTokenRequest`で検証し、要求の順のTokenを返す。
 * proofの`htm`は`POST`、`htu`は`requestUrl`とし、Tokenには`points:edit`を求める。
 * proofの再送の記録は`replayStore`へ集めるだけで、予約は`reserveWinnerProofs`で行う。
 * 検証できない落札者がいれば、その全員を`409 AUTHORIZATION_UNAVAILABLE`の`rejectedWinners`で返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#落札精算の引き落とし
 * @see ../routes/settlement-routes.worker.test.ts
 */
export async function verifyWinnerTokens(
  env: Env,
  requestUrl: string,
  winners: readonly WinnerCredential[],
  replayStore: BatchedDpopReplayStore,
): Promise<VerifiedAccessToken[]> {
  const tokens: (VerifiedAccessToken | null)[] = [];
  // CPUで署名を検証するため、並べずに順に検証する。
  for (const [index, { accessToken, dpopProof }] of winners.entries()) {
    tokens.push(
      await verifyWinnerToken(
        env,
        {
          authorizationHeader: `DPoP ${accessToken}`,
          dpopProofJwt: dpopProof,
          method: "POST",
          url: requestUrl,
        },
        replayStore.storeFor(index),
      ),
    );
  }
  throwIfRejected(tokens.flatMap((token, index) => (token === null ? [index] : [])));
  return tokens as VerifiedAccessToken[];
}

/**
 * `verifyWinnerTokens`で検証した全落札者のproofを、まとめて予約する。
 * 使用済みのproofと、要求の中で重なるproofの落札者がいれば、その全員を`409 AUTHORIZATION_UNAVAILABLE`の`rejectedWinners`で返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#落札精算の引き落とし
 */
export async function reserveWinnerProofs(replayStore: BatchedDpopReplayStore): Promise<void> {
  throwIfRejected(await replayStore.reserveCollected());
}

// --------------------------------------------------

/**
 * 1人の落札者のAccess TokenとDPoP proofを検証し、Tokenを返す。
 * 無効なTokenとproof、`points:edit`のないTokenは`null`とする。
 */
async function verifyWinnerToken(
  env: Env,
  input: ResourceRequestInput,
  replayStore: DpopReplayStore,
): Promise<VerifiedAccessToken | null> {
  try {
    const token = await verifyPointsAccessToken(env, input, replayStore);
    return token.scopes.includes(SETTLEMENT_SCOPE) ? token : null;
  } catch (error) {
    if (error instanceof InvalidAccessTokenError) return null;
    throw error;
  }
}

/**
 * 拒否する落札者の位置（昇順）があれば、`409 AUTHORIZATION_UNAVAILABLE`の`rejectedWinners`で返す。
 */
function throwIfRejected(indexes: readonly number[]): void {
  if (indexes.length === 0) return;
  const rejectedWinners: RejectedWinner[] = indexes.map((index) => ({
    index,
    reason: "AUTHORIZATION_UNAVAILABLE",
  }));
  throw new ProblemError("AUTHORIZATION_UNAVAILABLE", { rejectedWinners });
}
