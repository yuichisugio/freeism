import {
  allowInsecureRequests,
  customFetch,
  type DPoPHandle,
  type HttpRequestOptions,
  protectedResourceRequest,
  WWWAuthenticateChallengeError,
} from "oauth4webapi";

import { AccountsDependencyError } from "../../usecases/ports/accounts-gateway";
import { withDpopNonceRetry } from "./accounts-dpop";

/**
 * Accountsへの1回の要求の上限時間（ミリ秒）。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 */
export const ACCOUNTS_REQUEST_TIMEOUT_MS = 10_000;

/**
 * 要求先の接続先Accountsと、1回の要求の上限時間。
 * `origin`はURL Standardで直列化した値とする。
 */
export interface AccountsEndpoint {
  origin: string;
  timeoutMs: number;
}

/**
 * oauth4webapiの要求に共通して渡すoption。
 */
export type AccountsRequestOptions = Pick<
  HttpRequestOptions<string, unknown>,
  "signal" | typeof customFetch | typeof allowInsecureRequests
>;

/**
 * 資源API（照合・一覧取得）への要求に使う、接続先・Access Token・DPoPのhandle。
 * `dpop`は、Access Tokenを取得したときと同じhandleとする。
 */
export interface AccountsResourceRequest {
  endpoint: AccountsEndpoint;
  accessToken: string;
  dpop: DPoPHandle;
}

/**
 * 照合APIの識別子（Client Credentialsの`resource`）を返す。
 * @see ../../../../../accounts-web-app/docs/specification/v0.1/main.ja.md
 */
export function resourceIdentifierOf(origin: string): string {
  return `${origin}/api/v1`;
}

/**
 * oauth4webapiの要求に共通するoptionを作る。
 * 要求ごとに上限時間のsignalを付け、通信の失敗を`TIMEOUT`と`UNAVAILABLE`に分ける。
 * HTTPは、ローカルでだけ受け付けるloopbackのoriginのときに許す。
 */
export function accountsRequestOptions({
  origin,
  timeoutMs,
}: AccountsEndpoint): AccountsRequestOptions {
  return {
    signal: () => AbortSignal.timeout(timeoutMs),
    [customFetch]: async (url, options) => {
      try {
        return await fetch(url, options as RequestInit);
      } catch (cause) {
        const isTimeout = cause instanceof DOMException && cause.name === "TimeoutError";
        throw new AccountsDependencyError(isTimeout ? "TIMEOUT" : "UNAVAILABLE", null, { cause });
      }
    },
    [allowInsecureRequests]: origin.startsWith("http:"),
  };
}

/**
 * 応答の内容によらずHTTPの状態だけで決まる、一時的に使えない応答（429・5xx）を失敗にする。
 * 429では`Retry-After`を写す。
 */
export function assertAccountsAvailable(response: Response): Response {
  if (response.status === 429) {
    throw new AccountsDependencyError("UNAVAILABLE", response.headers.get("Retry-After"));
  }
  if (response.status >= 500) throw new AccountsDependencyError("UNAVAILABLE");
  return response;
}

/**
 * 資源API（`{origin}/api/v1{path}`）へ、JSONの本文を`QUERY`で送り、応答を返す。
 * `DPoP-Nonce`を求められたら1回だけ送り直し、401・403も応答として返す。
 * @see ../../../../../accounts-web-app/docs/specification/v0.1/main.ja.md
 */
export async function queryAccountsResource(
  { endpoint, accessToken, dpop }: AccountsResourceRequest,
  path: string,
  payload: unknown,
): Promise<Response> {
  const url = new URL(`${resourceIdentifierOf(endpoint.origin)}${path}`);
  const headers = new Headers({ "Content-Type": "application/json", Accept: "application/json" });
  const body = JSON.stringify(payload);
  const options = { ...accountsRequestOptions(endpoint), DPoP: dpop };
  return withDpopNonceRetry(() =>
    protectedResourceRequest(accessToken, "QUERY", url, headers, body, options),
  ).catch((error: unknown) => {
    // 401・403は`WWW-Authenticate`を付けて返るため、HTTPの状態で分類する。
    if (error instanceof WWWAuthenticateChallengeError) return error.response;
    throw error;
  });
}
