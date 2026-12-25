import { basicAuth } from "hono/basic-auth";
import { createMiddleware } from "hono/factory";

/**
 * BASIC認証に使うWorkerの変数。
 * 2つのsecretは、stagingとPRプレビューだけにある。
 */
export interface BasicAuthEnv {
  Bindings: Env & { BASIC_AUTH_USERNAME?: string; BASIC_AUTH_PASSWORD?: string };
}

/**
 * 共有テスト環境とPRプレビューで、BASIC認証を求める。
 * ビルド時の静的生成はsecretを持たずに画面を描画するため、secretがなければ認証を求めない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テスト環境の認証とprプレビュー
 */
export const stagingBasicAuth = createMiddleware<BasicAuthEnv>(async (c, next) => {
  const { APP_ENV, BASIC_AUTH_USERNAME: username, BASIC_AUTH_PASSWORD: password } = c.env;
  if (APP_ENV !== "staging" || !username || !password) return next();
  return basicAuth({ username, password })(c, next);
});
