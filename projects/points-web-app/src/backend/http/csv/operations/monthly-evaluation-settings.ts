import * as v from "valibot";

import { MONTHLY_EVALUATION_MODES } from "../../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
import type { MonthlyEvaluationSettingCsvInput } from "../../../usecases/csv-imports/monthly-evaluation-settings-csv";
import { amountSchema, evaluationMonthSchema, versionTextSchema } from "../../request-schemas";
import { blankWhen, optionalCell, requiredCell, requiredWhen } from "../csv-cells";
import type { CsvRowSpec } from "../read-csv-rows";

/**
 * 月別設定のCSVの列名。
 * テンプレートの列の順とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const COLUMNS = [
  "targetEvaluationCriterionId",
  "evaluationMonth",
  "evaluationMode",
  "sourceEvaluationCriterionId",
  "coefficient",
  "expectedVersion",
] as const;

/**
 * 列ごとのセルの検証。
 * 係数は、金額と同じ書式と桁数の符号付きの値とする。
 */
const cellsSchema = v.object({
  targetEvaluationCriterionId: requiredCell(v.string()),
  evaluationMonth: requiredCell(evaluationMonthSchema),
  evaluationMode: requiredCell(v.picklist(MONTHLY_EVALUATION_MODES)),
  sourceEvaluationCriterionId: optionalCell(v.string()),
  coefficient: optionalCell(amountSchema),
  expectedVersion: optionalCell(versionTextSchema),
});

type Cells = v.InferOutput<typeof cellsSchema>;

const isSubstitution = (cells: Cells) => cells.evaluationMode === "SUBSTITUTION";

/**
 * 月別設定のCSVの読み取り方。
 * 代用評価の行は代用元と係数を必須とし、直接評価の行は両方を空欄にする。
 * 新規の設定は`expectedVersion`を空欄、既存の設定は現在のversionとする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 * @see ../../routes/csv-import-monthly-evaluation-settings.worker.test.ts
 */
export const monthlyEvaluationSettingCsv: CsvRowSpec<
  (typeof COLUMNS)[number],
  MonthlyEvaluationSettingCsvInput
> = {
  maxRows: 1_000,
  columns: COLUMNS,
  rowSchema: v.pipe(
    cellsSchema,
    requiredWhen<Cells>("sourceEvaluationCriterionId", isSubstitution),
    requiredWhen<Cells>("coefficient", isSubstitution),
    blankWhen<Cells>(
      ["sourceEvaluationCriterionId", "coefficient"],
      (cells) => !isSubstitution(cells),
    ),
    v.transform(
      ({
        targetEvaluationCriterionId,
        evaluationMonth,
        evaluationMode,
        sourceEvaluationCriterionId,
        coefficient,
        expectedVersion,
      }): MonthlyEvaluationSettingCsvInput => ({
        evaluationCriterionId: targetEvaluationCriterionId,
        item:
          evaluationMode === "SUBSTITUTION"
            ? {
                evaluationMonth,
                evaluationMode,
                sourceEvaluationCriterionId: sourceEvaluationCriterionId!,
                coefficient: coefficient!,
                expectedVersion: expectedVersion ?? null,
              }
            : { evaluationMonth, evaluationMode, expectedVersion: expectedVersion ?? null },
      }),
    ),
  ),
};
