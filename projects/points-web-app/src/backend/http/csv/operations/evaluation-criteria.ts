import * as v from "valibot";

import {
  AUTO_DISTRIBUTION_MODES,
  EVALUATION_CRITERION_STATUSES,
  type EvaluationCriterionSettings,
} from "../../../domain/evaluation-criteria/evaluation-criterion";
import type { EvaluationCriterionCsvChange } from "../../../usecases/csv-imports/evaluation-criteria-csv";
import {
  evaluationCriterionDescriptionSchema,
  evaluationCriterionNameSchema,
} from "../../../../shared/schemas/managed-target";
import { positiveAmountSchema, versionTextSchema } from "../../request-schemas";
import {
  blankWhen,
  booleanCell,
  optionalCell,
  relatedUrlUpdateCell,
  requiredCell,
  requiredWhen,
} from "../csv-cells";
import type { CsvRowSpec } from "../read-csv-rows";

/**
 * 評価軸のCSVで、作成・更新する設定の列名。
 */
const SETTING_COLUMNS = [
  "status",
  "isPublic",
  "name",
  "description",
  "minimumUnit",
  "transferEnabled",
  "exchangeEnabled",
  "buyNowEnabled",
  "autoDistributionMode",
  "relatedUrl",
] as const;

/**
 * 評価軸のCSVの列名。
 * テンプレートの列の順とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const COLUMNS = [
  "operation",
  "evaluationCriterionId",
  "expectedVersion",
  ...SETTING_COLUMNS,
] as const;

/**
 * 列ごとのセルの検証。
 * 設定の値の条件は、フォームの作成・更新と同じとする。
 */
const cellsSchema = v.object({
  operation: requiredCell(v.picklist(["SAVE", "DELETE"])),
  evaluationCriterionId: optionalCell(v.string()),
  expectedVersion: optionalCell(versionTextSchema),
  status: optionalCell(v.picklist(EVALUATION_CRITERION_STATUSES)),
  isPublic: optionalCell(booleanCell),
  name: optionalCell(evaluationCriterionNameSchema),
  description: optionalCell(evaluationCriterionDescriptionSchema),
  minimumUnit: optionalCell(positiveAmountSchema),
  transferEnabled: optionalCell(booleanCell),
  exchangeEnabled: optionalCell(booleanCell),
  buyNowEnabled: optionalCell(booleanCell),
  autoDistributionMode: optionalCell(v.picklist(AUTO_DISTRIBUTION_MODES)),
  relatedUrl: relatedUrlUpdateCell,
});

type Cells = v.InferOutput<typeof cellsSchema>;

const isDelete = (cells: Cells) => cells.operation === "DELETE";
const isCreate = (cells: Cells) =>
  cells.operation === "SAVE" &&
  cells.evaluationCriterionId === undefined &&
  cells.expectedVersion === undefined;

/**
 * 評価軸のCSVの読み取り方。
 * 作成（IDと`expectedVersion`が空欄の保存）は名前・説明を必須とし、更新・削除はIDと`expectedVersion`の両方を必須とする。
 * 空欄の設定は、作成では初期値、更新では現在値の維持とする。
 * 削除の行は、設定の列を空欄にする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 * @see ../../routes/csv-import-evaluation-criteria.worker.test.ts
 */
export const evaluationCriterionCsv: CsvRowSpec<
  (typeof COLUMNS)[number],
  EvaluationCriterionCsvChange
> = {
  maxRows: 20,
  columns: COLUMNS,
  rowSchema: v.pipe(
    cellsSchema,
    requiredWhen<Cells>("evaluationCriterionId", (cells) => !isCreate(cells)),
    requiredWhen<Cells>("expectedVersion", (cells) => !isCreate(cells)),
    requiredWhen<Cells>("name", isCreate),
    requiredWhen<Cells>("description", isCreate),
    blankWhen<Cells>(SETTING_COLUMNS, isDelete),
    v.transform(
      ({
        operation,
        evaluationCriterionId,
        expectedVersion,
        ...settings
      }): EvaluationCriterionCsvChange => {
        if (operation === "DELETE") {
          return { operation, id: evaluationCriterionId!, expectedVersion: expectedVersion! };
        }
        const patch = definedSettingsOf(settings);
        if (evaluationCriterionId === undefined) {
          return {
            operation: "CREATE",
            draft: { ...patch, name: settings.name!, description: settings.description! },
          };
        }
        return {
          operation: "UPDATE",
          id: evaluationCriterionId,
          expectedVersion: expectedVersion!,
          patch,
        };
      },
    ),
  ),
};

// --------------------------------------------------

/**
 * 空欄でない設定の列だけを、設定の一部にする。
 */
function definedSettingsOf(
  settings: Omit<Cells, "operation" | "evaluationCriterionId" | "expectedVersion">,
): Partial<EvaluationCriterionSettings> {
  return Object.fromEntries(
    Object.entries(settings).filter(([, value]) => value !== undefined),
  ) as Partial<EvaluationCriterionSettings>;
}
