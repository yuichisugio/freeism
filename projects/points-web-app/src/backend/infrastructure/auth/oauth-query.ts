import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";

import { getAuth } from "./auth";

/**
 * OAuth Providerがログイン画面・同意画面へ付けた署名付きのクエリの、署名と期限を確かめる。
 * 標準の`verifyOAuthQueryParams`へ、認可サーバーが署名に使う`secret`を渡す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#同意と連携の開始
 */
export async function verifyOAuthQuery(env: Env, oauthQuery: string): Promise<boolean> {
  const { secret } = await getAuth(env).$context;
  return verifyOAuthQueryParams(oauthQuery, secret);
}
