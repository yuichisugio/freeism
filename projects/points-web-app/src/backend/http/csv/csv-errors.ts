import type * as v from "valibot";

import type { ProblemFieldError } from "../../../shared/contracts/problem-details";
import { UsecaseError, type UsecaseFieldError } from "../../usecases/usecase-error";
import { toFieldError } from "../middleware/json-body-middleware";

/**
 * セルの検証の問題を、行番号と列名を付けた入力エラーにする。
 * 列の中の要素（URLの一覧の2件目など）の問題も、列名を`field`にする。
 * コードと説明文は、JSON本文の検証と同じ変換を使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#失敗時の応答
 * @see ./csv-cells.test.ts
 */
export function cellErrorOf(row: number, issue: v.BaseIssue<unknown>): ProblemFieldError {
  const { code, message } = toFieldError(issue);
  const column = issue.path?.[0]?.key;
  return { row, ...(typeof column === "string" ? { field: column } : {}), code, message };
}

/**
 * ユースケースの件の項目のパス。
 * `entries.<位置>.<項目>`の位置と、件の中の項目のパス（`recipient.profileUrls.0`など）を取り出す。
 */
const ENTRY_FIELD = /^entries\.(\d+)(?:\.(.+))?$/;

/**
 * ユースケースの件ごとの失敗（`entries.<位置>.<項目>`）を、CSVの行と列の失敗にした例外を返す。
 * 位置はその位置の行番号にし、項目は`columnOf`で対応する列名にする。
 * 件に対応しない項目の失敗と、ほかの補足情報はそのまま保つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvアップロードのapi
 * @see ./csv-errors.test.ts
 */
export function csvRowErrorOf(
  error: UsecaseError,
  rows: readonly { row: number }[],
  columnOf: (itemField: string) => string | undefined,
): UsecaseError {
  const { errors = [], ...details } = error.details;
  const mapped = errors.map((fieldError): UsecaseFieldError => {
    const match = fieldError.field === undefined ? null : ENTRY_FIELD.exec(fieldError.field);
    if (match === null) return fieldError;
    const [, index = "", path] = match;
    const { field: _field, ...rest } = fieldError;
    const column = path === undefined ? undefined : columnOf(path);
    return {
      row: rows[Number(index)]!.row,
      ...(column === undefined ? {} : { field: column }),
      ...rest,
    };
  });
  return new UsecaseError(error.code, {
    ...details,
    ...(mapped.length > 0 ? { errors: mapped } : {}),
  });
}
