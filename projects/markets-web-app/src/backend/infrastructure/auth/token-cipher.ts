import type { AuthContext } from "better-auth";
import { decryptOAuthToken, setTokenUtil } from "better-auth/oauth2";

import type { Auth } from "./auth.ts";

/** `account`のトークンの暗号化と復号。 */
export interface TokenCipher {
  /** `undefined`は、そのまま返す。 */
  encrypt(token: string | undefined): Promise<string | undefined>;
  decrypt(encryptedToken: string): Promise<string>;
}

/**
 * Better Authが連携のときに使うものと同じ、標準の暗号化を使えるようにする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#トークンの保存と更新
 */
export function createTokenCipher(auth: Auth): TokenCipher {
  // `$context`の型は設定ごとに狭まり、標準の関数が受け取る型と一致しない。
  const getContext = async () => (await auth.$context) as unknown as AuthContext;
  return {
    encrypt: async (token) => (await setTokenUtil(token, await getContext())) ?? undefined,
    decrypt: async (encryptedToken) => decryptOAuthToken(encryptedToken, await getContext()),
  };
}
