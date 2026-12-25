import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createServer, type Plugin } from "vite";
import { getPlatformProxy } from "wrangler";

import { TEST_SECRETS } from "../../../backend/test/support/test-secrets.ts";
import { startExternalServices } from "./external-services.ts";
import { startFrontProxy } from "./front-proxy.ts";
import { APP_ORIGIN } from "./local-env.ts";
import { clearData, hasData, seedSampleData } from "./sample-data.ts";

/**
 * 見本データと偽の接続先で、画面の開発サーバーを`localhost:3001`に起動する。
 * ローカルのD1が空なら見本データを入れる。`--reset`を付けると、ローカルのD1の行をすべて消して入れ直す。
 * @example ./node_modules/.bin/tsx src/shared/test/support/dev-server.ts --reset
 */

/** `cloudflare.config.ts`の`development`のD1。 */
const DATABASE_ID = "00000000-0000-4000-8000-000000000001";

const VITE_PORT = 3011;

const CRON_INTERVAL_MS = 5 * 60 * 1000;

await prepareDatabase({ isReset: process.argv.includes("--reset") });
const stopExternalServices = await startExternalServices();

// `.env.*`の値より優先される。
Object.assign(process.env, TEST_SECRETS);
const vite = await createServer({
  plugins: [localFetch()],
  server: { host: "127.0.0.1", port: VITE_PORT },
});
await vite.listen();
const proxy = await startFrontProxy(VITE_PORT);
// 設定の変更でアプリを起動し直している間の失敗では、サーバーを止めない。
const cron = setInterval(() => void runCron().catch(console.error), CRON_INTERVAL_MS);
console.log(`${APP_ORIGIN} を起動しました。`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    clearInterval(cron);
    proxy.closeAllConnections();
    proxy.close();
    await Promise.all([vite.close(), stopExternalServices()]);
    process.exit();
  });
}

// --------------------------------------------------

/** 開発サーバーを起動する前に、同じ保存先のD1を開いて見本データを入れる。 */
async function prepareDatabase({ isReset }: { isReset: boolean }): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), "markets-seed-"));
  const configPath = join(directory, "wrangler.json");
  await writeFile(
    configPath,
    JSON.stringify({
      name: "markets-seed",
      compatibility_date: "2026-12-16",
      d1_databases: [{ binding: "DB", database_name: "markets", database_id: DATABASE_ID }],
    }),
  );
  const { env, dispose } = await getPlatformProxy<Pick<Env, "DB">>({
    configPath,
    envFiles: [],
    persist: { path: ".cloudflare/state/v3" },
  });
  try {
    if (isReset) await clearData(env.DB);
    if (!(await hasData(env.DB))) {
      await seedSampleData(env.DB);
      console.log("見本データを入れました。");
    }
  } finally {
    await dispose();
    await rm(directory, { recursive: true });
  }
}

/** Workerの入口より先に、外への要求を手元に限る処理を読み込ませる。 */
function localFetch(): Plugin {
  return {
    name: "markets-local-fetch",
    enforce: "pre",
    transform: {
      filter: { id: /\/src\/backend\/server\.ts$/ },
      handler: (code) => `import "/src/shared/test/support/local-fetch.ts";\n${code}`,
    },
  };
}

/** 開発サーバーでは動かないCron Triggersを、配信先と同じ間隔で呼ぶ。 */
async function runCron(): Promise<void> {
  const response = await fetch(`http://127.0.0.1:${VITE_PORT}/cdn-cgi/handler/scheduled`);
  if (!response.ok) console.error(`Cronの実行に失敗しました：${response.status}`);
}
