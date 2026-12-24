import { HttpHandler, HttpResponse } from "msw/http";
import { setupServer } from "msw/node";

import type { ProblemDetails } from "../../../shared/contracts/problem-details.ts";

/** テストで使う、ネットワークの置き換え。`setup.ts`が開始と終了を扱う。 */
export const server = setupServer();

/** 置き換えた経路が受け取った要求。 */
export interface ApiCall {
  request: Request;
  params: Record<string, string>;
  /** JSONの本文。本文のない要求では`undefined`とする。 */
  body: unknown;
}

/** 経路の応答。成功の応答は`dataResponse()`・`pageResponse()`、失敗は`problemResponse()`で作る。 */
type Respond = (call: ApiCall) => Response | Promise<Response>;

/**
 * Markets独自APIの1つの経路を置き換える。
 * `path`は`/api/v1`より後ろで書き、`:auctionId`のように変わる部分を示す。
 * 戻り値の配列には、受け取った要求が順に入る。
 */
export function mockApi(method: string, path: string, respond: Respond): ApiCall[] {
  return mockRoute(method, `/api/v1${path}`, respond);
}

/** Better Authの経路など、`/api/v1`の外の経路を置き換える。 */
export function mockRoute(method: string, path: string, respond: Respond): ApiCall[] {
  const calls: ApiCall[] = [];
  server.use(
    new HttpHandler(method, new URL(path, location.origin).href, async ({ request, params }) => {
      const isJson = request.headers.get("Content-Type")?.startsWith("application/json");
      const call: ApiCall = {
        request: request as Request,
        params: params as Record<string, string>,
        body: isJson ? await request.clone().json() : undefined,
      };
      calls.push(call);
      return respond(call);
    }),
  );
  return calls;
}

const REQUEST_ID = "req_test";

/** 1件か全件の成功の応答。 */
export function dataResponse(data: unknown, status = 200): Response {
  return HttpResponse.json({ data, meta: { requestId: REQUEST_ID } }, { status });
}

/** ページに分けた一覧の成功の応答。`meta`には、ページ情報と一覧ごとの項目を渡す。 */
export function pageResponse(items: unknown[], meta: Record<string, unknown> = {}): Response {
  return HttpResponse.json({
    data: items,
    meta: {
      requestId: REQUEST_ID,
      page: 1,
      pageSize: 20,
      hasPrevious: false,
      hasNext: false,
      ...meta,
    },
  });
}

/** Problem Detailsの失敗の応答。 */
export function problemResponse(
  status: number,
  code: ProblemDetails["code"],
  { headers, ...extra }: Partial<ProblemDetails> & { headers?: Record<string, string> } = {},
): Response {
  const problem: ProblemDetails = {
    type: `https://markets.freeism.app/problems/${code.toLowerCase().replaceAll("_", "-")}`,
    title: code,
    status,
    code,
    requestId: REQUEST_ID,
    ...extra,
  };
  return new HttpResponse(JSON.stringify(problem), {
    status,
    headers: {
      "Content-Type": "application/problem+json",
      "X-Request-Id": problem.requestId,
      ...headers,
    },
  });
}
