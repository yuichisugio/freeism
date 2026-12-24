import { createHmac } from "node:crypto";

import type { HashClaimToken } from "../../usecases/ports/hash-claim-token.ts";

/**
 * HMAC-SHA256で、落札証明のトークンのハッシュを求める関数を作る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#auction_claim_token
 */
export function createClaimTokenHasher(key: string): HashClaimToken {
  return (token) => createHmac("sha256", key).update(token).digest("hex");
}
