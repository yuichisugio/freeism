import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { TEST_SECRETS } from "../../../backend/test/support/test-secrets";

/**
 * E2Eで起動するWorkerのポートとorigin。
 * 開発サーバーのポート3000と重ねず、`APP_ORIGIN`にもこのoriginを渡す。
 * 起動のたびにD1を作り直すため、このポートで動いている別のサーバーは使い回さない。
 */
const E2E_PORT = 4173;
export const E2E_ORIGIN = `http://localhost:${E2E_PORT}`;

/**
 * `vp build`が出力する、ビルドしたWorkerの設定。
 * E2Eの起動とD1の読み書きは、どちらもこの設定から行う。
 */
export const BUILT_WORKER_CONFIG = "dist/server/wrangler.json";

/**
 * E2EのWorkerが使うローカルの保存先。
 * 開発サーバーの`.wrangler/state`と分け、起動のたびに作り直す。
 */
export const E2E_STATE_DIRECTORY = resolve(tmpdir(), "points-e2e-state");

/**
 * E2EのWorkerへ渡すsecretとorigin。
 * `vp build`が`.env.local`から写す`dist/server/.dev.vars`の値を、テスト用の値で上書きする。
 */
const E2E_WORKER_VARS = { ...TEST_SECRETS, APP_ORIGIN: E2E_ORIGIN };

/**
 * PlaywrightのwebServerで実行する、E2EのWorkerの起動コマンドを組み立てる。
 * 保存先を空にしてD1のマイグレーションを適用し、ビルドしたWorkerをWranglerのdevで起動する。
 * @see ../../../../playwright.config.ts
 */
export function e2eServerCommand(): string {
  const stateDirectory = JSON.stringify(E2E_STATE_DIRECTORY);
  const location = `--config ${BUILT_WORKER_CONFIG} --persist-to ${stateDirectory}`;
  const vars = Object.entries(E2E_WORKER_VARS)
    .map(([name, value]) => `--var ${JSON.stringify(`${name}:${value}`)}`)
    .join(" ");
  return [
    `rm -rf ${stateDirectory}`,
    `wrangler d1 migrations apply DB --local ${location}`,
    `wrangler dev ${location} --ip localhost --port ${E2E_PORT} ${vars}`,
  ].join(" && ");
}
