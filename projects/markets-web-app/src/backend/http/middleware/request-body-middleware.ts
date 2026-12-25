import { MIMEType } from "node:util";

import type { MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";

import { documentProblems, withDocumentation } from "../openapi.ts";
import { ApiError } from "../problem-details.ts";

const JSON_BODY_MAX_BYTES = 262_144;

/** CSVファイルの上限の5MiBに、区切り情報とほかの項目のための64KiBを足す。 */
const MULTIPART_BODY_MAX_BYTES = 5_308_416;

/**
 * JSON本文の形式と容量を、解析の前に検査する。
 * 本文を受け付ける経路で、`requestValidator("json", …)`の前に掛ける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#httpメソッドと入力
 */
export function jsonBody(): MiddlewareHandler {
  return requestBody({
    mediaType: "application/json",
    accepts: ({ params }) => (params.get("charset") ?? "utf-8").toLowerCase() === "utf-8",
    maxBytes: JSON_BODY_MAX_BYTES,
  });
}

/**
 * CSVを送るmultipart本文の形式と容量を、解析の前に検査する。
 * `requestValidator("form", …)`の前に掛ける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvの要求形式と容量上限
 */
export function multipartBody(): MiddlewareHandler {
  return requestBody({
    mediaType: "multipart/form-data",
    accepts: ({ params }) => params.has("boundary"),
    maxBytes: MULTIPART_BODY_MAX_BYTES,
  });
}

// --------------------------------------------------

interface BodyRequirement {
  mediaType: string;
  /** `Content-Type`のパラメーターが条件を満たすかを判定する。 */
  accepts: (contentType: MIMEType) => boolean;
  maxBytes: number;
}

function requestBody({ mediaType, accepts, maxBytes }: BodyRequirement): MiddlewareHandler {
  const limitBody = bodyLimit({
    maxSize: maxBytes,
    onError: () => {
      throw new ApiError("REQUEST_BODY_TOO_LARGE");
    },
  });
  const middleware = createMiddleware(async (c, next) => {
    if (c.req.method === "QUERY") c.header("Accept-Query", mediaType);
    const header = c.req.header("Content-Type");
    if (!header) throw new ApiError("MALFORMED_REQUEST");
    const contentType = parseContentType(header);
    if (contentType?.essence !== mediaType || !accepts(contentType)) {
      throw new ApiError("CONTENT_TYPE_UNSUPPORTED");
    }
    return limitBody(c, next);
  });
  return withDocumentation(middleware, {
    requestBody: { required: true, content: {} },
    responses: documentProblems(
      "MALFORMED_REQUEST",
      "REQUEST_BODY_TOO_LARGE",
      "CONTENT_TYPE_UNSUPPORTED",
    ),
  });
}

function parseContentType(header: string): MIMEType | undefined {
  try {
    return new MIMEType(header);
  } catch {
    return undefined;
  }
}
