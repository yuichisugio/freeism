import { Hono } from "hono";

import { createApp } from "./app";
import { basicAuthForStaging } from "./http/middleware/basic-auth-middleware";
import { withCountedD1 } from "./infrastructure/db/counting-d1-database";

/**
 * Honoアプリで処理する経路の接頭辞。
 * `cloudflare.config.ts`の`assets.runWorkerFirst`の配列と同じ経路にする。
 */
const API_PATH_PREFIXES = ["/api/", "/.well-known/"];

/**
 * Workerの`fetch`の処理を組み立てる。
 * APIと認証メタデータは、D1の呼び出しを数えるD1へ替えた環境でHonoアプリへ渡す。
 * それ以外の画面と静的ファイルの要求は、stagingとPRプレビューのBASIC認証の後に`env.ASSETS`から返す。
 * `env.ASSETS`に無い要求（開発サーバーと、ビルド時の静的生成）は、`renderScreen`（TanStack Start）で描画する。
 * 本番とローカルは静的ファイルを先に配信するため、画面の要求がWorkerへ届くのは、`run_worker_first: true`のstagingとPRプレビュー、開発サーバー、ビルド時の静的生成とする。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#テスト環境の認証とprプレビュー
 * @see ./request-routing.worker.test.ts
 */
export function createRequestHandler(
  renderScreen: (request: Request) => Response | Promise<Response>,
): (request: Request, env: Env, context: ExecutionContext) => Response | Promise<Response> {
  const apiApp = createApp();
  const screenApp = new Hono<{ Bindings: Env }>().use(basicAuthForStaging).all("*", async (c) => {
    const assetResponse = await c.env.ASSETS.fetch(c.req.raw);
    if (assetResponse.status !== 404) return assetResponse;
    return renderScreen(c.req.raw);
  });

  return (request, env, context) => {
    const { pathname } = new URL(request.url);
    if (API_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
      return apiApp.fetch(request, withCountedD1(env), context);
    }
    return screenApp.fetch(request, env, context);
  };
}
