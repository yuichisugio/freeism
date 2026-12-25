import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import * as v from "valibot";

import { documentMiddleware, requiredRequestBody } from "../openapi";
import { ProblemError } from "../problem-details";
import { validationHook } from "./json-body-middleware";

/**
 * CSVのフォーム送信の、区切り情報を含む本文全体の上限（5MiB＋64KiB）。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvの要求形式と容量上限
 */
export const CSV_FORM_MAX_BYTES = 5_308_416;

/**
 * CSVの`file`のファイル内容の上限（5MiB）。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvの要求形式と容量上限
 */
export const CSV_FILE_MAX_BYTES = 5_242_880;

/**
 * パラメーターを付けてもよい`multipart/form-data`。
 * 大文字・小文字を区別せず、`sValidator('form', ...)`が本文を解析する形式に含まれる書き方に限る。
 */
const MULTIPART_CONTENT_TYPE = /^multipart\/form-data(?:;\s*[a-zA-Z0-9-]+=[^;]+)*$/i;

/**
 * 区切り情報を示す`boundary`のパラメーター。
 */
const BOUNDARY_PARAMETER = /;\s*boundary=/i;

/**
 * multipart本文の形式と容量を、`sValidator('form', ...)`で解析する前に検査するミドルウェアを作る。
 * `Content-Type`の欠落は400、multipartでない・`boundary`がない本文は415、上限を超える本文は解析する前に413で拒否する。
 * QUERYでは、対応する問い合わせ形式を`Accept-Query`で示す。
 * 本文を必ず求めるため、OpenAPIの`requestBody`を必須として出し、413・415の失敗を出す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvの要求形式と容量上限
 * @see ./multipart-request.worker.test.ts
 * @see ../openapi.test.ts
 */
export function multipartBody() {
  const limitBody = bodyLimit({
    maxSize: CSV_FORM_MAX_BYTES,
    onError: () => {
      throw new ProblemError("REQUEST_BODY_TOO_LARGE");
    },
  });
  return documentMiddleware(
    createMiddleware(async function multipartBody(c, next) {
      if (c.req.method === "QUERY") c.header("Accept-Query", "multipart/form-data");
      const contentType = c.req.header("content-type");
      if (contentType === undefined) throw new ProblemError("MALFORMED_REQUEST");
      if (!MULTIPART_CONTENT_TYPE.test(contentType) || !BOUNDARY_PARAMETER.test(contentType)) {
        throw new ProblemError("CONTENT_TYPE_UNSUPPORTED");
      }
      return limitBody(c, next);
    }),
    requiredRequestBody("Request body or file too large"),
  );
}

// --------------------------------------------------

/**
 * CSVの検証が受け付けるフォーム。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
export const csvPreviewFormSchema = v.object({
  file: v.pipe(v.file(), v.maxSize(CSV_FILE_MAX_BYTES)),
});

/**
 * CSVの確定が受け付けるフォーム。
 * 検証と同じファイルに、検証で受け取った`validationHash`を加える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 */
export const csvCommitFormSchema = v.object({
  ...csvPreviewFormSchema.entries,
  validationHash: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
});

/**
 * CSVのフォームの検証の失敗を変換する。
 * ファイル内容の上限を超えた場合は`413 REQUEST_BODY_TOO_LARGE`、それ以外は共通の`422 VALIDATION_FAILED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvの要求形式と容量上限
 */
export function csvValidationHook(
  result: { success: true } | { success: false; error: readonly object[] },
): void {
  if (!result.success) {
    // `sValidator()`は、Valibotの検証で生じた問題をそのまま渡す。
    const issues = result.error as readonly v.BaseIssue<unknown>[];
    if (issues.some((issue) => issue.type === "max_size")) {
      throw new ProblemError("REQUEST_BODY_TOO_LARGE");
    }
  }
  validationHook(result);
}
