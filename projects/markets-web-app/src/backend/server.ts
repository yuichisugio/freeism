import { createApp, createAuctionRoomDependencies, createScheduledDependencies } from "./app.ts";
import { AuctionRoom as AuctionRoomBase } from "./infrastructure/auction-room/auction-room.ts";
import { runScheduledTasks } from "./usecases/run-scheduled-tasks.ts";

const app = createApp();

/** `app.ts`で組み立てた実装を渡した、Workerが公開するAuctionRoom。 */
export class AuctionRoom extends AuctionRoomBase {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env, createAuctionRoomDependencies(env));
  }
}

/**
 * Workerの配信入口。
 * APIはHonoアプリで処理し、画面と静的ファイルは`env.ASSETS`から返す。
 * `env.ASSETS`に無い画面の要求（開発サーバーと、ビルド時の静的生成）だけを、TanStack Startで描画する。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド
 */
export default {
  async fetch(request, env, context) {
    if (new URL(request.url).pathname.startsWith("/api/")) return app.fetch(request, env, context);
    const assetResponse = await env.ASSETS.fetch(request);
    if (assetResponse.status !== 404) return assetResponse;
    // 静的に読み込むと、Workers内のテストがこのファイルを読み込めない。
    const { default: startHandler } = await import("@tanstack/react-start/server-entry");
    return startHandler.fetch(request);
  },
  /** 5分ごとのCron Triggersで、取りこぼした処理の再開と、期限の切れた記録の削除を行う。 */
  async scheduled(_controller, env) {
    await runScheduledTasks(createScheduledDependencies(env));
  },
} satisfies ExportedHandler<Env>;
