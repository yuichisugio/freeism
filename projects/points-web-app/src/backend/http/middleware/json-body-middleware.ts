import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import * as v from "valibot";

import type { ProblemFieldError } from "../../../shared/contracts/problem-details";
import { documentMiddleware, requiredRequestBody } from "../openapi";
import { ProblemError } from "../problem-details";

/**
 * 通常のJSON要求の本文全体の上限（256KiB）。
 * パッケージの直接の構成1,000件を、関連URLと説明を含めて1回で送れる大きさとする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvの要求形式と容量上限
 */
const JSON_BODY_MAX_BYTES = 262_144;

/**
 * パラメーターを付けてもよい`application/json`。
 * 大文字・小文字を区別せず、`charset`などのパラメーターは解析して読み飛ばす。
 * JSONはUTF-8で読むため、`charset`の値で受け付けを変えない。
 * `sValidator('json', ...)`が本文を解析する形式に含まれる書き方に限る。
 */
const JSON_CONTENT_TYPE = /^application\/json(?:;\s*[a-zA-Z0-9-]+=[^;]+)*$/i;

/**
 * JSON本文の形式と容量を、`sValidator('json', ...)`で解析する前に検査するミドルウェアを作る。
 * `Content-Type`の欠落は400、JSON以外は415、上限を超える本文は解析する前に413で拒否する。
 * QUERYでは、対応する問い合わせ形式を`Accept-Query`で示す。
 * 本文を必ず求めるため、OpenAPIの`requestBody`を必須として出し、413・415の失敗を出す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#httpメソッドと入力
 * @see ./json-request.worker.test.ts
 * @see ../openapi.test.ts
 */
export function jsonBody(maxSize = JSON_BODY_MAX_BYTES) {
  const limitBody = bodyLimit({
    maxSize,
    onError: () => {
      throw new ProblemError("REQUEST_BODY_TOO_LARGE");
    },
  });
  return documentMiddleware(
    createMiddleware(async function jsonBody(c, next) {
      if (c.req.method === "QUERY") c.header("Accept-Query", "application/json");
      const contentType = c.req.header("content-type");
      if (contentType === undefined) throw new ProblemError("MALFORMED_REQUEST");
      if (!JSON_CONTENT_TYPE.test(contentType)) throw new ProblemError("CONTENT_TYPE_UNSUPPORTED");
      return limitBody(c, next);
    }),
    requiredRequestBody("Request body too large"),
  );
}

/**
 * 経路のスキーマが、項目の業務のコードを指定する説明文の形（`SCREAMING_SNAKE_CASE`）。
 * Valibotの既定の説明文は英文のため、この形にならない。
 */
const FIELD_ERROR_CODE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

/**
 * `sValidator()`の検証の失敗を、全経路で共通の`422 VALIDATION_FAILED`へ変換する。
 * 入れ子の項目は`getDotPath()`のパスを`field`へ入れる。
 * 説明文に入力値を含めないため、Valibotの既定の説明文は使わない。
 * 経路のスキーマが説明文へ業務のコード（`v.maxLength(100, "ACCOUNTS_CONNECTION_DISPLAY_NAME_INVALID")`など）を指定した問題は、そのコードを`code`に使う。
 * 項目がない場合は、業務のコードを指定していても`REQUIRED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export function validationHook(
  result: { success: true } | { success: false; error: readonly object[] },
): void {
  if (result.success) return;
  // `sValidator()`は、Valibotの検証で生じた問題をそのまま渡す。
  const issues = result.error as readonly v.BaseIssue<unknown>[];
  throw new ProblemError("VALIDATION_FAILED", { errors: issues.map(toFieldError) });
}

// --------------------------------------------------

/**
 * Valibotの問題を、入力エラーの1件へ変換する。
 * CSVのセルの検証も、同じコードと説明文を使う。
 * @see ../csv/csv-errors.ts
 * @see ./json-body-middleware.test.ts
 */
export function toFieldError(issue: v.BaseIssue<unknown>): ProblemFieldError {
  const field = v.getDotPath(issue);
  const fieldPart = field === null ? {} : { field };
  if (issue.kind === "schema" && issue.received === "undefined") {
    return { ...fieldPart, code: "REQUIRED", message: "Enter a value." };
  }
  const defaultCode = issue.kind === "schema" ? "INVALID_TYPE" : issue.type.toUpperCase();
  return {
    ...fieldPart,
    code: FIELD_ERROR_CODE.test(issue.message) ? issue.message : defaultCode,
    message: fieldErrorMessageOf(issue),
  };
}

/**
 * 入力エラーの説明文を返す。
 * 正規表現は利用者に読めないため、書式の誤りは文書の書式を案内する決まった文にする。
 */
function fieldErrorMessageOf(issue: v.BaseIssue<unknown>): string {
  if (issue.type === "regex") return "Enter a value in the documented format.";
  return issue.expected === null ? "Enter a valid value." : `Expected ${issue.expected}.`;
}
