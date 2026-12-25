import * as v from "valibot";

import type { InputErrorCode } from "../../shared/contracts/error-codes.ts";
import { toInputErrorCode } from "../../shared/contracts/input-error-code.ts";
import type { InputError } from "../../shared/contracts/problem-details.ts";

const FORMAT_MESSAGE = "Enter a value in the documented format.";

/** 入力エラーの修正を説明する英語の文。 */
const INPUT_ERROR_MESSAGES = {
  REQUIRED: "This field is required.",
  INVALID_TYPE: "Enter a value of the documented type.",
  INVALID_FORMAT: FORMAT_MESSAGE,
  INVALID_LENGTH: "Enter a value within the documented length.",
  OUT_OF_RANGE: "Enter a value within the documented range.",
  DUPLICATED: "Remove the duplicated value.",
  INVALID_AMOUNT: FORMAT_MESSAGE,
  INVALID_PERIOD: "Set the start time before the end time.",
  PRICE_NOT_MULTIPLE_OF_TICK: "Enter a multiple of the package tick.",
  BUY_NOW_NOT_ALLOWED: "Remove the buy-now price. An evaluation criterion does not allow it.",
  POINTS_ITEM_NOT_FOUND: "Choose an item available to the selected Points connection.",
  POINTS_ITEM_INACTIVE: "Choose an active item.",
  POINTS_PROVIDER_UNAVAILABLE: "Choose a Points provider that accepts new auctions.",
  TOO_MANY_POINTS_ITEMS: "Reduce the number of packages and evaluation criteria.",
  POINTS_LINK_REQUIRED: "Enter one of your active Points connections.",
  CSV_COLUMN_COUNT_MISMATCH: "Match the number of columns to the header.",
  CSV_HEADER_DUPLICATED: "Remove the duplicated column.",
  CSV_HEADER_MISSING: "Add the missing column.",
  CSV_HEADER_UNKNOWN: "Remove the unknown column.",
  CSV_MALFORMED: "Fix the CSV syntax.",
  CSV_ENCODING_INVALID: "Save the file as UTF-8.",
  CSV_NO_DATA_ROWS: "Add at least one data row.",
  CSV_TOO_MANY_ROWS: "Reduce the number of rows.",
} satisfies Record<InputErrorCode, string>;

/** 入力エラーに、コードに対応する説明を加える。 */
export function describeInputError(error: Omit<InputError, "message">): InputError {
  return { ...error, message: INPUT_ERROR_MESSAGES[error.code] };
}

/**
 * Valibotの検証エラーを、応答の`errors`へ変換する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 */
export function toInputErrors(issues: readonly v.BaseIssue<unknown>[]): InputError[] {
  return issues.map((issue) => {
    const field = v.getDotPath(issue);
    return describeInputError({ ...(field !== null && { field }), code: toInputErrorCode(issue) });
  });
}
