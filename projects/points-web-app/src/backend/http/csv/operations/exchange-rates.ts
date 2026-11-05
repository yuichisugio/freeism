import * as v from "valibot";

import { EXCHANGE_RATE_STATUSES } from "../../../domain/exchange-rates/exchange-rate";
import type { ExchangeRateCsvChange } from "../../../usecases/csv-imports/exchange-rates-csv";
import { positiveAmountSchema } from "../../request-schemas";
import {
  blankWhen,
  enumCell,
  optionalCell,
  requiredCell,
  requiredWhen,
  versionCell,
} from "../csv-cells";
import type { CsvRowSpec } from "../read-csv-rows";

/**
 * 交換倍率のCSVの列名。
 * テンプレートの列の順とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const COLUMNS = [
  "operation",
  "sourceEvaluationCriterionId",
  "targetEvaluationCriterionId",
  "multiplier",
  "status",
  "expectedVersion",
] as const;

/**
 * 列ごとのセルの検証。
 * 倍率は、金額と同じ書式と桁数の正の値とする。
 */
const cellsSchema = v.object({
  operation: requiredCell(enumCell(["SAVE", "DELETE"])),
  sourceEvaluationCriterionId: requiredCell(v.string()),
  targetEvaluationCriterionId: requiredCell(v.string()),
  multiplier: optionalCell(positiveAmountSchema),
  status: optionalCell(enumCell(EXCHANGE_RATE_STATUSES)),
  expectedVersion: optionalCell(versionCell),
});

type Cells = v.InferOutput<typeof cellsSchema>;

const isSave = (cells: Cells) => cells.operation === "SAVE";
const isDelete = (cells: Cells) => cells.operation === "DELETE";

/**
 * 交換倍率のCSVの読み取り方。
 * 保存の行は状態を必須とし、新規作成（`expectedVersion`が空欄）は倍率も必須とする。
 * 削除の行は`expectedVersion`を必須とし、倍率・状態を空欄にする。
 * 交換元と交換先が同じ軸の誤りは、交換先の列の誤りとする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 * @see ../../routes/csv-import-exchange-rates.worker.test.ts
 */
export const exchangeRateCsv: CsvRowSpec<(typeof COLUMNS)[number], ExchangeRateCsvChange> = {
  maxRows: 1_000,
  columns: COLUMNS,
  rowSchema: v.pipe(
    cellsSchema,
    v.forward(
      v.check((cells) => cells.sourceEvaluationCriterionId !== cells.targetEvaluationCriterionId),
      ["targetEvaluationCriterionId"],
    ),
    requiredWhen<Cells>("status", isSave),
    requiredWhen<Cells>(
      "multiplier",
      (cells) => isSave(cells) && cells.expectedVersion === undefined,
    ),
    requiredWhen<Cells>("expectedVersion", isDelete),
    blankWhen<Cells>(["multiplier", "status"], isDelete),
    v.transform(
      ({ operation, multiplier, status, expectedVersion, ...pair }): ExchangeRateCsvChange =>
        operation === "SAVE"
          ? {
              operation,
              ...pair,
              multiplier: multiplier ?? null,
              status: status!,
              expectedVersion: expectedVersion ?? null,
            }
          : { operation, ...pair, expectedVersion: expectedVersion! },
    ),
  ),
};
