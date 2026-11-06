import { http, HttpResponse } from "msw";
import { vi } from "vite-plus/test";

import { server } from "./msw-server";

/**
 * Points独自APIのProblem Details（`application/problem+json`）の失敗の応答を作る。
 * `problem`は、状態コードと通信IDの既定の値に重ねる本文とし、操作ごとの拡張項目も入れられる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export function problemResponse(
  status: number,
  problem: Record<string, unknown> & { code: string },
  headers: Record<string, string> = {},
): Response {
  return new HttpResponse(JSON.stringify({ status, requestId: "req_1", ...problem }), {
    status,
    headers: { "Content-Type": "application/problem+json", ...headers },
  });
}

/**
 * 呼ばれるたびに、応答を順に返す関数を作る。
 * 応答を使い切った後は、最後の応答を返し続ける。
 */
export function sequentialResponses(responses: (() => Response)[]): () => Response {
  let count = 0;
  return () => {
    count += 1;
    return responses[Math.min(count, responses.length) - 1]!();
  };
}

// --------------------------------------------------

/**
 * 一覧のページ情報の既定の値。
 */
const FIRST_PAGE_META = {
  requestId: "req_1",
  page: 1,
  pageSize: 20,
  hasPrevious: false,
  hasNext: false,
};

/**
 * 成功の本文`{ data, meta }`を作る。
 * `meta`には、既定の1ページ目のページ情報に`meta`を重ねる。
 */
export function bodyOf(data: unknown, meta: Record<string, unknown> = {}) {
  return { data, meta: { ...FIRST_PAGE_META, ...meta } };
}

/**
 * 指定した経路の`QUERY`に`respond`の応答を返し、送られた本文を順に記録した配列を返す。
 * `respond`は要求の本文を受け取り、応答を返す。
 */
export function mockQuery(
  path: string,
  respond: (body: Record<string, unknown>) => Response | Promise<Response>,
): Record<string, unknown>[] {
  const bodies: Record<string, unknown>[] = [];
  server.use(
    http.all(`/api/v1${path}`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      bodies.push(body);
      return respond(body);
    }),
  );
  return bodies;
}

/**
 * `fetch()`へ渡した設定を、APIの経路ごとに記録する。
 * MSWが受け取る要求は`credentials`を保たないため、Cookieを送るかは`fetch()`の設定で確かめる。
 */
export function spyApiCredentials(): (path: string) => (RequestCredentials | undefined)[] {
  const fetchSpy = vi.spyOn(globalThis, "fetch");
  return (path) =>
    fetchSpy.mock.calls
      .filter(([input]) => input === `/api/v1${path}`)
      .map(([, init]) => init?.credentials);
}
