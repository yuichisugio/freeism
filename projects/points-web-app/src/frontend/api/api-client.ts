import {
  POINTS_ERROR_CODES,
  type PointsErrorCode,
  type ProblemDetails,
  type ProblemFieldError,
} from "../../shared/contracts/problem-details";

/**
 * Points独自APIの経路の先頭。
 * 画面と同じoriginのAPIを呼ぶ。
 */
const API_BASE_PATH = "/api/v1";

/**
 * APIを呼ぶときの認証の扱い。
 * `public`は公開の取得としてCookieを送らず、`session`は同じoriginのCookieセッションを送る。
 */
export type ApiAccess = "public" | "session";

/**
 * Points独自APIのHTTPメソッド。
 */
type ApiMethod = "QUERY" | "POST" | "PUT" | "PATCH" | "DELETE";

/**
 * APIの要求。
 * `body`はJSONで送る値、CSVは`FormData`とする。
 * `DELETE`以外で`body`を省くと、`{}`を送る。
 * 条件のない`QUERY`や本文`{}`を求める`POST`の本文を、呼び出し側で書かずに済ませるためである。
 * `signal`は、TanStack Queryの`queryFn`が受け取る中止の合図を渡す。
 */
export interface ApiRequest {
  method?: ApiMethod;
  body?: unknown;
  access?: ApiAccess;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

// --------------------------------------------------

/**
 * Points独自APIの失敗。
 * Problem Detailsの本文から、エラーコード・入力エラー・待ち時間・通信IDを取り出して持つ。
 * Problem Detailsでない応答（配信基盤の障害など）は、`code`と`problem`を`null`とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export class ApiError extends Error {
  readonly code: PointsErrorCode | null;
  readonly errors: ProblemFieldError[];
  /** `Retry-After`の待ち時間の秒数。指定がなければ`null`とする。 */
  readonly retryAfterSeconds: number | null;
  /** `X-Request-Id`の通信ID。 */
  readonly requestId: string | null;

  constructor(
    readonly status: number,
    readonly problem: ProblemDetails | null,
    headers: Headers,
  ) {
    super(problem?.code ?? `HTTP ${status}`);
    this.name = "ApiError";
    this.code = problem?.code ?? null;
    this.errors = problem?.errors ?? [];
    this.retryAfterSeconds = parseRetryAfter(headers.get("Retry-After"));
    this.requestId = headers.get("X-Request-Id") ?? problem?.requestId ?? null;
  }
}

/**
 * 指定した対象が見つからない失敗（`404 RESOURCE_NOT_FOUND`）か。
 * 公開画面では、存在しない対象と見られない非公開の対象を、同じ見つからない表示にする。
 */
export function isResourceNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.code === "RESOURCE_NOT_FOUND";
}

/**
 * `Retry-After`の値を、待つ秒数にする。
 * HTTP標準の秒数とHTTP日時を受け付け、過ぎた日時は0秒とする。
 * @see https://www.rfc-editor.org/rfc/rfc9110.html#name-retry-after
 */
function parseRetryAfter(value: string | null): number | null {
  if (value === null) return null;
  if (/^\d+$/.test(value)) return Number(value);
  const retryAt = Date.parse(value);
  return Number.isNaN(retryAt) ? null : Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
}

/**
 * Points独自APIのエラーコードか。
 */
function isPointsErrorCode(code: unknown): code is PointsErrorCode {
  return POINTS_ERROR_CODES.includes(code as PointsErrorCode);
}

/**
 * 失敗の本文を、Points独自APIのエラーコードを持つ場合だけProblem Detailsとして受け取る。
 */
function problemOf(body: unknown): ProblemDetails | null {
  return typeof body === "object" && body !== null && isPointsErrorCode(Reflect.get(body, "code"))
    ? (body as ProblemDetails)
    : null;
}

/**
 * 失敗の応答の本文を、Points独自APIのProblem Detailsとして読む。
 * `application/problem+json`で、Points独自APIのエラーコードを持つ本文だけを受け取る。
 */
async function readProblem(response: Response): Promise<ProblemDetails | null> {
  const mediaType = response.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (mediaType !== "application/problem+json") return null;
  return problemOf(await response.json().catch(() => null));
}

/**
 * Better Authの標準の経路の失敗を、Points独自APIの失敗と同じ`ApiError`にする。
 * Better Authのクライアントは失敗の本文を`error`へ展開するため、その`status`と本文の項目を受け取る。
 * 回数の制限（`RATE_LIMITED`）や退会済み（`ACCOUNT_CLOSED`）のように、Points独自APIのエラーコードを返した失敗は、そのコードで示す。
 * Better Auth独自のコードの失敗は、状態コードだけの失敗とする。
 * @see ./api-client.test.ts
 */
export function authApiErrorOf(error: { status: number; code?: string }): ApiError {
  return new ApiError(error.status, problemOf(error), new Headers());
}

// --------------------------------------------------

/**
 * Points独自APIを同じoriginの`fetch()`で呼び、成功の本文を返す。
 * 成功の本文は、`{ data, meta }`か、JSONエクスポートのような操作ごとの形とする。
 * 応答は実行時に検証せず、`shared/contracts`の型として受け取る。
 * 失敗の応答は`ApiError`として投げ、通信の失敗と中止は`fetch()`の例外のまま投げる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpメソッドと入力
 * @see ./api-client.test.ts
 */
export async function requestApi<TBody>(
  path: string,
  { method = "QUERY", body, access = "session", idempotencyKey, signal }: ApiRequest = {},
): Promise<TBody> {
  const headers = new Headers({ Accept: "application/json, application/problem+json" });
  if (idempotencyKey !== undefined) headers.set("Idempotency-Key", idempotencyKey);
  const payload = body ?? (method === "DELETE" ? undefined : {});
  // `FormData`は、`fetch()`が区切り情報を含む`Content-Type`を付ける。
  if (payload !== undefined && !(payload instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }
  const response = await fetch(`${API_BASE_PATH}${path}`, {
    method,
    headers,
    body: payload === undefined || payload instanceof FormData ? payload : JSON.stringify(payload),
    credentials: access === "public" ? "omit" : "same-origin",
    signal,
  });
  if (!response.ok)
    throw new ApiError(response.status, await readProblem(response), response.headers);
  // 削除などの本文のない成功（204）は、`TBody`に`void`を指定して受け取る。
  if (response.status === 204) return undefined as TBody;
  return (await response.json()) as TBody;
}
