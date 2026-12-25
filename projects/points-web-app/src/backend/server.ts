import startHandler from "@tanstack/react-start/server-entry";

import { runDailyJobs } from "./app";
import { withCountedD1 } from "./infrastructure/db/counting-d1-database";
import { createRequestHandler } from "./request-routing";

/**
 * Workerの配信入口。
 * 要求の振り分けは`createRequestHandler()`に任せ、静的ファイルに無い画面はTanStack Startで描画する。
 * Cron Triggersの起動では、D1の呼び出しを数えるD1へ替えた環境を渡し、その実行の予算の判定に使う。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド
 * @see ./request-routing.ts
 */
export default {
  fetch: createRequestHandler((request) => startHandler.fetch(request)),

  /**
   * Cron Triggersの日次の起動を受ける。
   */
  scheduled(controller, env) {
    return runDailyJobs(withCountedD1(env), controller.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
