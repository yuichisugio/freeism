import type * as v from "valibot";

import { AMOUNT_PATTERN } from "../utils/amount.ts";
import { INPUT_ERROR_CODES, type InputErrorCode } from "./error-codes.ts";

const inputErrorCodes: ReadonlySet<string> = new Set(INPUT_ERROR_CODES);

/**
 * Valibotの検証エラーを、入力エラーのコードへ変換する。
 * `v.check()`などの独自の検査は、メッセージに入力エラーのコードを渡す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export function toInputErrorCode(issue: v.BaseIssue<unknown>): InputErrorCode {
  if (inputErrorCodes.has(issue.message)) return issue.message as InputErrorCode;
  if (issue.kind === "schema") return issue.received === "undefined" ? "REQUIRED" : "INVALID_TYPE";
  if (issue.requirement === AMOUNT_PATTERN) return "INVALID_AMOUNT";
  switch (issue.type) {
    case "safe_integer":
      return Number.isInteger(issue.input) ? "OUT_OF_RANGE" : "INVALID_TYPE";
    case "min_value":
    case "max_value":
      return "OUT_OF_RANGE";
    case "min_length":
    case "max_length":
    case "min_code_points":
    case "max_code_points":
    case "max_bytes":
      return "INVALID_LENGTH";
    default:
      return "INVALID_FORMAT";
  }
}
