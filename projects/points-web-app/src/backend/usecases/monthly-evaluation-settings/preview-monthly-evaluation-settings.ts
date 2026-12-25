import { validationHashOfMonths } from "../../domain/substitution/monthly-confirmation-hash";
import {
  type MonthlyEvaluationPreviewChange,
  type MonthlyEvaluationPreviewMonth,
  type MonthlyEvaluationSettingInput,
  type MonthlyEvaluationSettingPlanningDependencies,
  planMonthlyEvaluationSettings,
} from "./plan-monthly-evaluation-settings";

/**
 * 試算の`changes`の1ページの件数。
 */
const CHANGES_PAGE_SIZE = 20;

/**
 * 月別設定の各月を試算し、月ごとの項目・受取先ごとの増減の1ページ・確定で送り返す`validationHash`を返す。
 * 月の項目と`validationHash`はページによらず同じとし、`changes`は全部の月をまとめて20件ずつに分ける。
 * 何も書かない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidmonthly-evaluation-settingspreview
 * @see ../../http/routes/monthly-evaluation-setting-routes.worker.test.ts
 */
export async function previewMonthlyEvaluationSettings(
  deps: MonthlyEvaluationSettingPlanningDependencies,
  {
    actorId,
    evaluationCriterionId,
    items,
    page,
  }: {
    actorId: string;
    evaluationCriterionId: string;
    items: readonly MonthlyEvaluationSettingInput[];
    page: number;
  },
): Promise<{
  preview: {
    months: MonthlyEvaluationPreviewMonth[];
    changes: MonthlyEvaluationPreviewChange[];
    validationHash: string;
  };
  pageInfo: { page: number; pageSize: number; hasNext: boolean };
}> {
  const { months } = await planMonthlyEvaluationSettings(deps, {
    actorId,
    evaluationCriterionId,
    items: items.map((item, index) => ({ index, item })),
    idempotencyKey: null,
  });
  const changes = months.flatMap((month) => month.changes);
  const offset = (page - 1) * CHANGES_PAGE_SIZE;
  return {
    preview: {
      months: months.map(({ month }) => month),
      changes: changes.slice(offset, offset + CHANGES_PAGE_SIZE),
      validationHash: await validationHashOfMonths(
        months.map(({ confirmationHash }) => confirmationHash),
      ),
    },
    pageInfo: {
      page,
      pageSize: CHANGES_PAGE_SIZE,
      hasNext: changes.length > offset + CHANGES_PAGE_SIZE,
    },
  };
}
