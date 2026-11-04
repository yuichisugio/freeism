import startHandler from "@tanstack/react-start/server-entry";

import { createApp, runDailyJobs } from "./app";
import { withCountedD1 } from "./infrastructure/db/counting-d1-database";

/**
 * Honoアプリで処理する経路の接頭辞。
 * `wrangler.jsonc`の`assets.run_worker_first`と同じ経路にする。
 */
const API_PATH_PREFIXES = ["/api/", "/.well-known/"];

const app = createApp();

/**
 * Workerの配信入口。
 * APIと認証メタデータはHonoアプリへ、それ以外の画面の要求はTanStack Startへ渡す。
 * 本番は静的ファイルを先に配信するため、画面の要求は開発サーバーと、ビルド時のSPAの初期HTMLの生成で届く。
 * 要求とCron Triggersの起動ごとに、D1の呼び出しを数えるD1へ替えた環境を渡し、その実行の予算の判定に使う。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド
 */
export default {
  fetch(request, env, context) {
    const { pathname } = new URL(request.url);
    if (API_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
      return app.fetch(request, withCountedD1(env), context);
    }
    return startHandler.fetch(request);
  },

  /**
   * Cron Triggersの日次の起動を受ける。
   */
  scheduled(controller, env) {
    return runDailyJobs(withCountedD1(env), controller.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
