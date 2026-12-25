import * as v from "valibot";

import type { ExchangeRequest } from "../../../usecases/exchanges/plan-exchange";
import { positiveAmountSchema } from "../../request-schemas";
import { optionalCell, requiredCell } from "../csv-cells";
import type { CsvRowSpec } from "../read-csv-rows";

/**
 * 交換のCSVの列名。
 * テンプレートの列の順とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const COLUMNS = [
  "sourceEvaluationCriterionId",
  "sourceAmount",
  "targetEvaluationCriterionId",
  "targetAmount",
] as const;

/**
 * 列ごとのセルの検証。
 * 金額は、フォームの交換と同じ正の金額とする。
 */
const cellsSchema = v.object({
  sourceEvaluationCriterionId: requiredCell(v.string()),
  sourceAmount: optionalCell(positiveAmountSchema),
  targetEvaluationCriterionId: requiredCell(v.string()),
  targetAmount: optionalCell(positiveAmountSchema),
});

/**
 * 交換のCSVの読み取り方。
 * 交換元と同じ交換先は交換先の列の誤り、消費上限と希望最低受取額の両方の指定・両方の空欄は列を持たない行の誤りとし、コードはフォームと同じにする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 * @see ../../routes/csv-import-exchanges.worker.test.ts
 */
export const exchangeCsv: CsvRowSpec<(typeof COLUMNS)[number], ExchangeRequest> = {
  maxRows: 1_000,
  columns: COLUMNS,
  rowSchema: v.pipe(
    cellsSchema,
    v.forward(
      v.check(
        (cells) => cells.sourceEvaluationCriterionId !== cells.targetEvaluationCriterionId,
        "EXCHANGE_SAME_EVALUATION_CRITERION",
      ),
      ["targetEvaluationCriterionId"],
    ),
    v.check(
      (cells) => (cells.sourceAmount === undefined) !== (cells.targetAmount === undefined),
      "SOURCE_OR_TARGET_AMOUNT_REQUIRED",
    ),
    v.transform(({ sourceAmount, targetAmount, ...pair }): ExchangeRequest => ({
      ...pair,
      input:
        sourceAmount === undefined
          ? { basis: "TARGET_AMOUNT", amount: targetAmount! }
          : { basis: "SOURCE_AMOUNT", amount: sourceAmount },
    })),
  ),
};
