import * as v from "valibot";

/** Pointsの応答のうち、結果の判定に使う部分。 */
export interface PointsResponse {
  status: number;
  body: unknown;
  /** 失敗の応答の、Problem Detailsの`code`。Pointsの形式でない応答では`undefined`とする。 */
  code: string | undefined;
  /** 失敗の応答の、PointsのリクエストID。 */
  requestId: string | undefined;
  retryAfter: string | undefined;
}

/** 応答の本文を読む。成功の本文がJSONでなければ、例外を投げる。 */
export async function readPointsResponse(response: Response): Promise<PointsResponse> {
  const body: unknown = response.ok
    ? await response.json()
    : await response.json().catch(() => undefined);
  const problem = v.is(problemSchema, body) ? body : undefined;
  return {
    status: response.status,
    body,
    code: problem?.code,
    requestId: problem?.requestId,
    retryAfter: response.headers.get("Retry-After") ?? undefined,
  };
}

// --------------------------------------------------

const problemSchema = v.object({ code: v.string(), requestId: v.optional(v.string()) });
