import { basicAuth } from "hono/basic-auth";
import { createMiddleware } from "hono/factory";

/**
 * stagingとPRプレビュー（`APP_ENV`が`staging`）の画面と静的ファイルを、Worker SecretのBASIC認証で守る。
 * secretが未設定なら認証を求めない。
 * ビルド時の静的生成はsecretを持たずに画面を描画するためである。
 * 配信後の疎通確認で、未認証の画面の要求が401になることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テスト環境の認証とprプレビュー
 * @see ../../request-routing.worker.test.ts
 * @see ../../../shared/test/e2e/smoke/deployment.test.ts
 */
export const basicAuthForStaging = createMiddleware<{ Bindings: Env }>(async (c, next) => {
  const { APP_ENV, BASIC_AUTH_USERNAME: username, BASIC_AUTH_PASSWORD: password } = c.env;
  if (APP_ENV !== "staging" || !username || !password) {
    await next();
    return;
  }
  return basicAuth({ username, password })(c, next);
});
