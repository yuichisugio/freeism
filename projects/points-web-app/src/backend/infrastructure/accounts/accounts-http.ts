import { allowInsecureRequests, customFetch, type HttpRequestOptions } from "oauth4webapi";

import { AccountsDependencyError } from "../../usecases/ports/accounts-gateway";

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
