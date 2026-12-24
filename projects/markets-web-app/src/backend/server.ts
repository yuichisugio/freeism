import { Hono } from "hono";

import { createApp, createAuctionRoomDependencies, createScheduledDependencies } from "./app.ts";
import { type BasicAuthEnv, stagingBasicAuth } from "./http/middleware/basic-auth-middleware.ts";
import { AuctionRoom as AuctionRoomBase } from "./infrastructure/auction-room/auction-room.ts";
import { runScheduledTasks } from "./usecases/run-scheduled-tasks.ts";

const api = createApp();

/**
 * 画面と静的ファイルを返すHonoアプリ。
 * BASIC認証の`401`と`_headers`の値を、変えずにそのまま返す。
 * `env.ASSETS`に無い画面の要求（開発サーバーと、ビルド時の静的生成）だけを、TanStack Startで描画する。
 */
const screens = new Hono<BasicAuthEnv>().use(stagingBasicAuth).all("*", async (c) => {
  const assetResponse = await c.env.ASSETS.fetch(c.req.raw);
  if (assetResponse.status !== 404) return assetResponse;
  // 静的に読み込むと、Workers内のテストがこのファイルを読み込めない。
  const { default: startHandler } = await import("@tanstack/react-start/server-entry");
  return startHandler.fetch(c.req.raw);
});

/** `app.ts`で組み立てた実装を渡した、Workerが公開するAuctionRoom。 */
export class AuctionRoom extends AuctionRoomBase {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env, createAuctionRoomDependencies(env));
  }
}

/**
 * Workerの配信入口。
 * APIと、画面・静的ファイルの要求を振り分ける。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド
 */
export default {
  fetch(request, env, context) {
    const app = new URL(request.url).pathname.startsWith("/api/") ? api : screens;
    return app.fetch(request, env, context);
  },
  /** 5分ごとのCron Triggersで、取りこぼした処理の再開と、期限の切れた記録の削除を行う。 */
  async scheduled(_controller, env) {
    await runScheduledTasks(createScheduledDependencies(env));
  },
} satisfies ExportedHandler<Env>;
