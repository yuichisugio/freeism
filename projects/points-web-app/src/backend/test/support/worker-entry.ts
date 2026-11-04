import { createApp, runDailyJobs } from "../../app";
import { withCountedD1 } from "../../infrastructure/db/counting-d1-database";

const app = createApp();

/**
 * Workersのテスト用の入口。
 * 配信入口の`server.ts`は画面を描画するTanStack Startを含むため、Honoアプリと日次Cronだけを公開する。
 * 配信入口と同じく、D1の呼び出しを数えるD1へ替えた環境を渡す。
 * @see ../../../../vite.config.ts
 */
export default {
  fetch: (request, env, context) => app.fetch(request, withCountedD1(env), context),
  scheduled: (controller, env) => runDailyJobs(withCountedD1(env), controller.scheduledTime),
} satisfies ExportedHandler<Env>;
