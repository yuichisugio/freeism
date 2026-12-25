import type { RequestIdVariables } from "hono/request-id";

import type { SessionUser } from "../infrastructure/auth/session-user";

/**
 * 今回の通信IDを持つHonoの環境型。
 * Points APIのすべての経路の環境型が満たす。
 */
export type RequestIdEnv = { Variables: RequestIdVariables };

/**
 * Points APIのHonoの環境型。
 * 通信ごとに、Pointsが発行した`requestId`を持つ。
 */
export type ApiEnv = {
  Bindings: Env;
  Variables: RequestIdVariables;
};

/**
 * Points独自API（`/api/v1`）のHonoの環境型。
 * `sessionUser`は、CookieセッションかOAuth認証で確かめた本人、または未ログインの`null`とする。
 */
export type V1Env = {
  Bindings: Env;
  Variables: RequestIdVariables & { sessionUser: SessionUser | null };
};
