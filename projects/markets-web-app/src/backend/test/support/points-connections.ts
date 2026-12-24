import { env } from "cloudflare:workers";

import { createAuth } from "../../infrastructure/auth/auth.ts";
import { createTokenCipher } from "../../infrastructure/auth/token-cipher.ts";
import { pointsConnectionFactory } from "./factories.ts";
import type { FakePointsServer } from "./oauth-server.ts";

const cipher = createTokenCipher(createAuth(env));

/**
 * 偽のPointsが発行したトークンを持つ、Points連携を作る。
 * Points本人の`sub`は、返した行の`accountId`とする。
 */
export async function linkToPoints(
  points: FakePointsServer,
  {
    userId,
    isExpired = false,
    ...overrides
  }: { userId: string; isExpired?: boolean; updatedAt?: Date },
) {
  const accountId = crypto.randomUUID();
  const { accessToken, refreshToken } = points.issueTokens(accountId);
  return pointsConnectionFactory.create({
    userId,
    accountId,
    accessToken: await cipher.encrypt(accessToken),
    refreshToken: await cipher.encrypt(refreshToken),
    accessTokenExpiresAt: new Date(Date.now() + (isExpired ? -1_000 : 900_000)),
    ...overrides,
  });
}
