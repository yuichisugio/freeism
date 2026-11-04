import { createApp, runDailyJobs } from "../../app";

const app = createApp();

/**
 * Workersのテスト用の入口。
 * 配信入口の`server.ts`は画面を描画するTanStack Startを含むため、Honoアプリと日次Cronだけを公開する。
 * @see ../../../../vite.config.ts
 */
export default {
  fetch: (request, env, context) => app.fetch(request, env, context),
  scheduled: (controller, env) => runDailyJobs(env, controller.scheduledTime),
} satisfies ExportedHandler<Env>;
