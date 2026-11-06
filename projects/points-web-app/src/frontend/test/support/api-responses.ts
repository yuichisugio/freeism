import { HttpResponse } from "msw";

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
