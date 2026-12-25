import type { ProblemDetails } from "../../shared/contracts/problem-details.ts";

const API_BASE_PATH = "/api/v1";

/**
 * Markets独自APIへの1回の要求。
 * `path`は`/api/v1`より後ろで書き、IDなどの値を入れるときは`apiPath`で作る。
 */
export interface ApiRequest {
  method: "QUERY" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  /** JSONにする値か、ファイルを送る`FormData`。省くと`{}`を送る。 */
  body?: object;
  idempotencyKey?: string;
  signal?: AbortSignal;
}

/**
 * APIが返した失敗。
 * Markets独自APIの失敗は`problem`を持ち、途中の経路が返した失敗は状態コードだけを持つ。
 */
export class ApiError extends Error {
  override name = "ApiError";
  readonly status: number;
  /** 問い合わせに使う通信ID。 */
  readonly requestId: string | null;
  readonly retryAfterSeconds: number | null;
  readonly problem: ProblemDetails | undefined;

  constructor(response: Response, problem: ProblemDetails | undefined) {
    super(`The API responded with ${response.status} ${problem?.code ?? ""}`.trim());
    this.status = response.status;
    this.requestId = response.headers.get("X-Request-Id");
    this.retryAfterSeconds = parseRetryAfter(response.headers.get("Retry-After"));
    this.problem = problem;
  }

  get code(): ProblemDetails["code"] | undefined {
    return this.problem?.code;
  }
}

/** 応答を受け取れなかった失敗。 */
export class ConnectionError extends Error {
  override name = "ConnectionError";
}

/**
 * Markets独自APIを呼び、成功の本文を返す。
 * 本文は実行時に検証せず、`shared/contracts`の型として受け取る。
 * @throws {ApiError} 失敗の応答を受け取った場合
 * @throws {ConnectionError} 応答を受け取れなかった場合
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export async function sendApiRequest<Response>(request: ApiRequest): Promise<Response> {
  const response = await fetchApi(request);
  if (!response.ok) throw new ApiError(response, await readProblem(response));
  return (response.status === 204 ? undefined : await response.json()) as Response;
}

/** 値を1つの区切りとして書き出し、APIの経路を作る。 */
export function apiPath(strings: TemplateStringsArray, ...values: string[]): string {
  return String.raw({ raw: strings }, ...values.map(encodeURIComponent));
}

// --------------------------------------------------

async function fetchApi({ method, path, body = {}, idempotencyKey, signal }: ApiRequest) {
  const headers = new Headers({ Accept: "application/json, application/problem+json" });
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  const hasJson = method !== "DELETE" && !(body instanceof FormData);
  if (hasJson) headers.set("Content-Type", "application/json");
  try {
    return await fetch(`${API_BASE_PATH}${path}`, {
      method,
      headers,
      signal,
      ...(method !== "DELETE" && { body: hasJson ? JSON.stringify(body) : (body as FormData) }),
    });
  } catch (cause) {
    throw new ConnectionError("The API did not respond", { cause });
  }
}

async function readProblem(response: Response): Promise<ProblemDetails | undefined> {
  const isProblem = response.headers.get("Content-Type")?.startsWith("application/problem+json");
  return isProblem ? ((await response.json()) as ProblemDetails) : undefined;
}

/** `Retry-After`の秒数か日時を、待つ秒数にする。 */
export function parseRetryAfter(value: string | null): number | null {
  if (value === null) return null;
  const seconds = /^\d+$/.test(value)
    ? Number(value)
    : Math.ceil((Date.parse(value) - Date.now()) / 1_000);
  return Number.isNaN(seconds) ? null : Math.max(seconds, 0);
}
