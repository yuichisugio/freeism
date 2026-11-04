import { Hono } from "hono";

import { getAuth } from "./infrastructure/auth/auth";

type AppEnv = { Bindings: Env };

/**
 * Points APIのHonoアプリを組み立てる。
 * Better Authの認証APIは`/api/auth`、Points独自のAPIは`/api/v1`の配下へ置く。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#各領域の役割と依存関係
 */
export function createApp() {
  const v1 = new Hono<AppEnv>();
  return new Hono<AppEnv>()
    .on(["GET", "POST"], "/api/auth/*", (c) => getAuth(c.env).handler(c.req.raw))
    .route("/api/v1", v1);
}
