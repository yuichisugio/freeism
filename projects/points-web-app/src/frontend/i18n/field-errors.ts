import type { FieldError } from "react-hook-form";

import {
  POINTS_ERROR_CODES,
  type PointsErrorCode,
  type ProblemFieldError,
} from "../../shared/contracts/problem-details";
import type { FieldErrorCode, Messages } from "./messages";

/**
 * 検証の定義が、項目の業務のコードを指定する説明文の形（`SCREAMING_SNAKE_CASE`）。
 * Valibotの既定の説明文は英文のため、この形にならない。
 */
const FIELD_ERROR_CODE_PATTERN = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/;

/**
 * 入力エラーの説明を、表示言語の文言にする。
 * 入力エラーの辞書にあるコードはその説明、Points独自APIのエラーコードと同じコード（CSVの行の`INSUFFICIENT_BALANCE`など）はエラーコードの説明とする。
 * どちらにもないコードは、APIの英語の説明`message`を表示する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 * @see ../components/problem-message.test.tsx
 */
export function fieldErrorText(
  { code, message }: Pick<ProblemFieldError, "code" | "message">,
  messages: Messages,
): string {
  if (Object.hasOwn(messages.fieldErrors, code)) {
    return messages.fieldErrors[code as FieldErrorCode];
  }
  if (POINTS_ERROR_CODES.includes(code as PointsErrorCode)) {
    return messages.errorCodes[code as PointsErrorCode];
  }
  return message;
}

/**
 * React Hook Formの項目の誤りを、表示言語の文言にする。
 * Valibot resolverの誤りは、検証の定義が指定した業務のコードを説明文に、検証の種類を`type`に持つ。
 * サーバーと同じく、業務のコードがあればそのコード、なければ検証の種類を大文字にしたものをコードとする。
 * 誤りがなければ`undefined`を返す。
 * @see ../../backend/http/middleware/json-body-middleware.ts
 */
export function formErrorText(
  error: Pick<FieldError, "type" | "message"> | undefined,
  messages: Messages,
): string | undefined {
  if (error === undefined) return undefined;
  const message = error.message ?? "";
  const code = FIELD_ERROR_CODE_PATTERN.test(message) ? message : String(error.type).toUpperCase();
  return fieldErrorText({ code, message }, messages);
}
