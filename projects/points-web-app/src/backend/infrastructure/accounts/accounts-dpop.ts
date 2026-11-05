import { DPoP, isDPoPNonceError, modifyAssertion, type DPoPHandle } from "oauth4webapi";

import type { AccountsKeyPair } from "./accounts-key-vault";

/**
 * DPoP proof（RFC 9449）を作るhandleを作る。
 * proofの`htm`・`htu`・`iat`・`jti`と照合APIでの`ath`はoauth4webapiが付け、受け取った`DPoP-Nonce`はoriginごとに覚えて次のproofへ入れる。
 * oauth4webapiはEd25519鍵の`alg`を`Ed25519`にするため、Accountsが受け付ける`EdDSA`に置き換える。
 * @see https://www.rfc-editor.org/rfc/rfc9449.html
 */
export function createAccountsDpop(dpopKey: AccountsKeyPair): DPoPHandle {
  return DPoP({}, dpopKey, {
    [modifyAssertion]: (header) => {
      header.alg = "EdDSA";
    },
  });
}

/**
 * `DPoP-Nonce`を求められたら、受け取ったnonceで1回だけ送り直す（RFC 9449 §8・§9）。
 */
export async function withDpopNonceRetry<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!isDPoPNonceError(error)) throw error;
    return operation();
  }
}
