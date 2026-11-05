import type * as v from "valibot";

import { UsecaseError, type UsecaseFieldError } from "../../usecases/usecase-error";
import { toFieldError } from "../middleware/json-body-middleware";
import type { ProblemFieldError } from "../problem-details";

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
 * ユースケースの件の項目のパスを、CSVの列名へ対応付ける方法。
 * `itemsPath`は件の配列の項目名（`entries`など）、`columnOf`は件の中の項目のパス（`recipient.profileUrls.0`など）を列名にする関数とする。
 */
export interface CsvItemFieldMapping {
  itemsPath: string;
  columnOf: (itemField: string) => string | undefined;
}

/**
 * ユースケースの件ごとの失敗を、CSVの行と列の失敗にした例外を返す。
 * `errors`の`<itemsPath>.<位置>.<項目>`は、その位置の行番号と、項目に対応する列名にする。
 * `itemIndexes`は、失敗した位置の行ごとに、例外のコードを持つ入力エラーにする。
 * 件に対応しない項目の失敗と、ほかの補足情報はそのまま保つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvアップロードのapi
 * @see ./csv-errors.test.ts
 */
export function csvRowErrorOf(
  error: UsecaseError,
  rows: readonly { row: number }[],
  { itemsPath, columnOf }: CsvItemFieldMapping,
): UsecaseError {
  const { itemIndexes = [], errors = [], ...details } = error.details;
  const itemField = new RegExp(`^${itemsPath}\\.(\\d+)(?:\\.(.+))?$`);
  const fieldErrors = errors.map((fieldError): UsecaseFieldError => {
    const match = fieldError.field === undefined ? null : itemField.exec(fieldError.field);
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
  const indexErrors = itemIndexes.map((index): UsecaseFieldError => ({
    row: rows[index]!.row,
    code: error.code,
    message: "Fix this row and upload the file again.",
  }));
  const mapped = [...fieldErrors, ...indexErrors];
  return new UsecaseError(error.code, {
    ...details,
    ...(mapped.length > 0 ? { errors: mapped } : {}),
  });
}
