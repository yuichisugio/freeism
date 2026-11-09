import { runDailyJobs } from "../../app";
import { withCountedD1 } from "../../infrastructure/db/counting-d1-database";
import { createRequestHandler } from "../../request-routing";

/**
 * Workersのテスト用の入口。
 * 配信入口の`server.ts`は画面を描画するTanStack Startを含むため、画面の描画だけを404に替え、振り分けは配信入口と同じ`createRequestHandler()`を使う。
 * Workerのテストの環境には`env.ASSETS`が無いため、Workerのテストは画面を要求しない。
 * @see ../../request-routing.ts
 * @see ../../../../vite.config.ts
 */
export default {
  fetch: createRequestHandler(() => new Response(null, { status: 404 })),
  scheduled: (controller, env) => runDailyJobs(withCountedD1(env), controller.scheduledTime),
} satisfies ExportedHandler<Env>;
