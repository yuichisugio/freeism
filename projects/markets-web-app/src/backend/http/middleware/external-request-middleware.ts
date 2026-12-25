import { createMiddleware } from "hono/factory";
import { timeout } from "hono/timeout";

import type { AppEnv } from "../app-env.ts";
import { ApiError } from "../problem-details.ts";

/** 外部サービスから情報を取得する操作の、待機時間の上限。 */
const EXTERNAL_REQUEST_TIMEOUT_MS = 15_000;

/**
 * 外部サービスの応答を待つ取得APIの、待機時間を制限する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#httpリクエストhttpレスポンス
 */
export const externalRequestTimeout = timeout(
  EXTERNAL_REQUEST_TIMEOUT_MS,
  new ApiError("DEPENDENCY_UNAVAILABLE"),
);

/**
 * 応答を返した後や、利用者が接続を切った後も、始めた処理を最後まで続ける。
 * トークンの更新が途中で止まると、入れ替わった後のRefresh Tokenを失い、再認可が必要になるためである。
 * `externalRequestTimeout`の後に掛ける。
 */
export const completeAfterDisconnect = createMiddleware<AppEnv>(async (c, next) => {
  const completion = next();
  c.executionCtx.waitUntil(Promise.allSettled([completion]));
  await completion;
});
