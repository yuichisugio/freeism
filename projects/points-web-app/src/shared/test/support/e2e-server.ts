import { createTestServer } from "@cloudflare/test-server";
import { bindings } from "cf/config";

import { TEST_SECRETS } from "../../../backend/test/support/test-secrets";

/**
 * E2Eで使う、ビルドしたWorkerのサーバー。
 */
export interface E2EServer {
  /** ブラウザで開くorigin。 */
  origin: string;
  /** Workerと同じ変数とバインディング。 */
  env: Env;
  close(): Promise<void>;
}

/**
 * `vp build`の出力を、空のD1へマイグレーションを適用して起動する。
 * ポートは起動のたびに空いている番号になるため、起動した後のoriginを`APP_ORIGIN`へ渡す。
 * @see ./e2e-fixtures.ts
 */
export async function startE2EServer(): Promise<E2EServer> {
  const server = createTestServer({ remoteBindings: false, workers: [workerInput(TEST_SECRETS)] });
  const { url } = await server.listen();
  const origin = `http://localhost:${url.port}`;
  await server.update((options) => ({
    ...options,
    workers: [workerInput({ ...TEST_SECRETS, APP_ORIGIN: origin })],
  }));
  const worker = server.getWorker();
  await worker.applyD1Migrations("DB", { dir: "src/backend/infrastructure/db/drizzle" });
  return { origin, env: await worker.getEnv<Env>(), close: () => server.close() };
}

// --------------------------------------------------

/**
 * ビルドしたWorkerと、テスト用の値で上書きする変数。
 */
function workerInput(vars: Record<string, string>) {
  return {
    projectDir: ".",
    envOverrides: Object.fromEntries(
      Object.entries(vars).map(([name, value]) => [name, bindings.text(value)]),
    ),
  };
}
