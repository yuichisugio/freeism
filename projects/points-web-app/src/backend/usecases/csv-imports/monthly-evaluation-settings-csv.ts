import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import { parseAmount } from "../../domain/money/amount";
import type { IdempotentRequest } from "../idempotency/execute-idempotently";
import {
  type MonthlyEvaluationPreviewMonth,
  type MonthlyEvaluationSettingIssue,
  type MonthlyEvaluationSettingItem,
  type MonthlyEvaluationSettingTarget,
  type PlannedMonthlyEvaluationSetting,
  planMonthlyEvaluationSettingTargets,
} from "../monthly-evaluation-settings/plan-monthly-evaluation-settings";
import {
  commitPlannedMonth,
  MONTH_COMMIT_ATTEMPTS,
  MONTH_COMMIT_D1_CALLS,
} from "../monthly-evaluation-settings/update-monthly-evaluation-settings";
import type { EvaluationCriterionRepository } from "../ports/evaluation-criterion-repository";
import type { AuditContext } from "../ports/log-writer";
import type { MonthlyEvaluationSettingRepository } from "../ports/monthly-evaluation-setting-repository";
import { UsecaseError, type UsecaseFieldError } from "../usecase-error";
import {
  type CsvRowCommitDependencies,
  type CsvRowCommitter,
  commitCsvRows,
  type PlannedCsvRow,
} from "./commit-csv-rows";
import {
  type CsvCommitData,
  csvCommitResultOf,
  type CsvRow,
  type CsvRowPreview,
  csvRowFailureOf,
  csvRowPreviewOf,
  type CsvRowResult,
  rowErrorOf,
  rowHash,
} from "./csv-import";

/**
 * 月別設定のCSVの1行の入力。
 * `evaluationCriterionId`は付与先の評価軸とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
export interface MonthlyEvaluationSettingCsvInput {
  evaluationCriterionId: string;
  item: MonthlyEvaluationSettingItem;
}

/**
 * 月別設定のCSVの、確認画面に表示する行。
 * 受取先ごとの増減は返さず、月の要約だけを返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
export type MonthlyEvaluationSettingCsvView = MonthlyEvaluationPreviewMonth & {
  row: number;
  evaluationCriterionId: string;
};

/**
 * 月別設定のCSVの、確定した行の結果。
 * 月別設定の行は元取引の初回行を作らないため、`firstLedgerEntryId`は`null`とする。
 */
export interface MonthlyEvaluationSettingCsvResult extends CsvRowResult {
  firstLedgerEntryId: null;
}

/**
 * 月別設定のCSVの計画が使う、評価軸・月別設定の読み出し先と時計。
 */
export interface MonthlyEvaluationSettingCsvPlanningDependencies {
  criteria: Pick<EvaluationCriterionRepository, "findManyForActor">;
  monthlySettings: Pick<MonthlyEvaluationSettingRepository, "findSnapshot" | "findMonthResults">;
  clock: () => number;
}

/**
 * 月別設定のCSVの確定が使う依存。
 */
export interface MonthlyEvaluationSettingCsvCommitDependencies
  extends MonthlyEvaluationSettingCsvPlanningDependencies, CsvRowCommitDependencies {
  monthlySettings: Pick<
    MonthlyEvaluationSettingRepository,
    "findSnapshot" | "findMonthResults" | "commitMonth" | "hasRequestRows"
  >;
}

/**
 * 計画した月別設定の1行。
 */
interface PlannedMonthlyEvaluationSettingRow extends PlannedCsvRow {
  input: MonthlyEvaluationSettingCsvInput;
  planned: PlannedMonthlyEvaluationSetting;
}

/**
 * 計画のD1の呼び出し回数。
 * 付与先の評価軸と管理権限・月別設定の状態・評価結果の読み出しを1回ずつとする。
 */
const PLANNING_D1_CALLS = 3;

/**
 * 計画の誤りの項目名に対応する、CSVの列名。
 */
const COLUMN_OF_FIELD = {
  sourceEvaluationCriterionId: "sourceEvaluationCriterionId",
  coefficient: "coefficient",
  expectedVersion: "expectedVersion",
} as const;

/**
 * 月別設定のCSVの全行をファイルの記載順に試算し、確認画面の結果を返す。
 * 何も保存しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 * @see ../../http/routes/csv-import-monthly-evaluation-settings.worker.test.ts
 */
export async function previewMonthlyEvaluationSettingsCsv(
  deps: MonthlyEvaluationSettingCsvPlanningDependencies,
  { actorId, rows }: { actorId: string; rows: readonly CsvRow<MonthlyEvaluationSettingCsvInput>[] },
): Promise<CsvRowPreview<MonthlyEvaluationSettingCsvView>> {
  const planned = await planMonthlyRows(deps, { actorId, rows, phase: "PREVIEW" });
  return csvRowPreviewOf(
    planned.map(
      ({ row, confirmationHash, input: { evaluationCriterionId }, planned: { month } }) => ({
        row,
        confirmationHash,
        view: { row, evaluationCriterionId, ...month },
        amounts: [
          { evaluationCriterionId, amount: parseAmount(month.summary.positiveTotal) },
          { evaluationCriterionId, amount: parseAmount(month.summary.negativeTotal) },
        ],
        // 同じ付与先と月の行は重複として拒否するため、同じ内容の新規行の組を作らない。
        duplicate: null,
      }),
    ),
  );
}

/**
 * 月別設定のCSVを、行順に1行ずつ確定する。
 * 各行の訂正の契機と後続の分配は、冪等な実行が次の行より先に同じ要求の中で進める。
 * 各行は確定の直前に計画し直し、確認値が変われば`CONFIRMATION_CHANGED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 * @see ../../http/routes/csv-import-monthly-evaluation-settings.worker.test.ts
 */
export function commitMonthlyEvaluationSettingsCsv(
  deps: MonthlyEvaluationSettingCsvCommitDependencies,
  {
    actorId,
    rows,
    validationHash,
    request,
    audit,
  }: {
    actorId: string;
    rows: readonly CsvRow<MonthlyEvaluationSettingCsvInput>[];
    validationHash: string;
    request: IdempotentRequest;
    audit: AuditContext & { requestId: string };
  },
): Promise<IdempotencyResult<CsvCommitData<MonthlyEvaluationSettingCsvResult>>> {
  return commitCsvRows(
    deps,
    new MonthlyEvaluationSettingRowCommitter(deps, {
      actorId,
      request,
      requestId: audit.requestId,
    }),
    {
      rows,
      validationHash,
      request,
      audit: {
        ...audit,
        operation: "commitMonthlyEvaluationSettingsCsv",
        resourceType: "MONTHLY_EVALUATION_SETTING",
      },
    },
  );
}

// --------------------------------------------------

/**
 * 全行の付与先の管理権限を1回で読み、ファイルの記載順に試算する。
 * 同じ付与先と月の2行目以降は`CSV_DUPLICATE_TARGET`、前の行で変える付与先と月を代用元にする行は`SUBSTITUTION_SOURCE_CHANGED_IN_FILE`とする。
 * 計画できない行の誤りは、全行分をまとめて投げる。
 */
async function planMonthlyRows(
  deps: MonthlyEvaluationSettingCsvPlanningDependencies,
  {
    actorId,
    rows,
    phase,
  }: {
    actorId: string;
    rows: readonly CsvRow<MonthlyEvaluationSettingCsvInput>[];
    phase: "PREVIEW" | "COMMIT";
  },
): Promise<PlannedMonthlyEvaluationSettingRow[]> {
  const criteria = await deps.criteria.findManyForActor(
    [...new Set(rows.map(({ input }) => input.evaluationCriterionId))],
    actorId,
  );
  const errors: UsecaseFieldError[] = [];
  const targets: MonthlyEvaluationSettingTarget[] = [];
  const earlierTargets = new Set<string>();
  rows.forEach(({ row, input: { evaluationCriterionId, item } }, index) => {
    const key = pairKeyOf(evaluationCriterionId, item.evaluationMonth);
    if (earlierTargets.has(key)) {
      errors.push(rowErrorOf(row, "evaluationMonth", "CSV_DUPLICATE_TARGET"));
      return;
    }
    const dependsOnEarlierRow =
      item.evaluationMode === "SUBSTITUTION" &&
      earlierTargets.has(pairKeyOf(item.sourceEvaluationCriterionId, item.evaluationMonth));
    earlierTargets.add(key);
    const criterion = criteria.get(evaluationCriterionId);
    if (criterion === undefined || !criterion.manageable) {
      errors.push(
        rowErrorOf(
          row,
          "targetEvaluationCriterionId",
          criterion?.isPublic === true ? "PERMISSION_DENIED" : "RESOURCE_NOT_FOUND",
        ),
      );
      return;
    }
    if (dependsOnEarlierRow) {
      errors.push({
        row,
        field: "sourceEvaluationCriterionId",
        code: "SUBSTITUTION_SOURCE_CHANGED_IN_FILE",
        message: "Choose a source whose month is not changed by an earlier row in the file.",
      });
      return;
    }
    targets.push({ index, item, criterion });
  });
  const { months } = await planMonthlyEvaluationSettingTargets(deps, {
    actorId,
    targets,
    idempotencyKey: null,
    onIssues: (_kind, issues) =>
      errors.push(...issues.map((issue) => rowErrorOfIssue(rows, issue))),
  });
  if (errors.length > 0) {
    throw csvRowFailureOf(
      errors.toSorted((left, right) => left.row! - right.row!),
      phase,
    );
  }
  return Promise.all(
    months.map(async (planned) => {
      const { row, input } = rows[planned.index]!;
      return {
        row,
        input,
        planned,
        // 月の確認値は付与先を含まないため、付与先と合わせて行の確認値にする。
        confirmationHash: await rowHash({
          evaluationCriterionId: input.evaluationCriterionId,
          monthHash: planned.confirmationHash,
        }),
      };
    }),
  );
}

/**
 * 計画の誤りを、行番号と列名を付けた行の誤りにする。
 */
function rowErrorOfIssue(
  rows: readonly CsvRow<MonthlyEvaluationSettingCsvInput>[],
  { index, field, code, message }: MonthlyEvaluationSettingIssue,
): UsecaseFieldError {
  return {
    row: rows[index]!.row,
    ...(field === null ? {} : { field: COLUMN_OF_FIELD[field] }),
    code,
    message,
  };
}

/**
 * 付与先と評価対象月の組の鍵を作る。
 */
function pairKeyOf(evaluationCriterionId: string, evaluationMonth: string): string {
  return JSON.stringify([evaluationCriterionId, evaluationMonth]);
}

/**
 * 月別設定のCSVの行を、1行を1単位として、設定・バージョン・契機・冪等性の結果の1回のbatchで確定する。
 */
class MonthlyEvaluationSettingRowCommitter implements CsvRowCommitter<
  MonthlyEvaluationSettingCsvInput,
  PlannedMonthlyEvaluationSettingRow,
  MonthlyEvaluationSettingCsvResult
> {
  readonly planningCalls = PLANNING_D1_CALLS;
  readonly unitCalls = PLANNING_D1_CALLS + MONTH_COMMIT_D1_CALLS * MONTH_COMMIT_ATTEMPTS;

  constructor(
    private readonly deps: MonthlyEvaluationSettingCsvCommitDependencies,
    private readonly context: { actorId: string; request: IdempotentRequest; requestId: string },
  ) {}

  hasCommittedRows(): Promise<boolean> {
    return this.deps.monthlySettings.hasRequestRows(
      this.context.actorId,
      this.context.request.scope.idempotencyKey,
    );
  }

  planRows(
    rows: readonly CsvRow<MonthlyEvaluationSettingCsvInput>[],
  ): Promise<PlannedMonthlyEvaluationSettingRow[]> {
    return planMonthlyRows(this.deps, { actorId: this.context.actorId, rows, phase: "COMMIT" });
  }

  takeUnit(planned: readonly PlannedMonthlyEvaluationSettingRow[]) {
    const [first, ...rest] = planned;
    return { unit: [first!], rest };
  }

  async commitUnit(
    [planned]: readonly PlannedMonthlyEvaluationSettingRow[],
    current: IdempotencyResult<CsvCommitData<MonthlyEvaluationSettingCsvResult>> | null,
    inputPending: boolean,
  ): Promise<IdempotencyResult<CsvCommitData<MonthlyEvaluationSettingCsvResult>> | null> {
    const { actorId, request, requestId } = this.context;
    const { row, input, confirmationHash } = planned!;
    // 前の行の確定と訂正の後の状態で、この行だけを計画し直す。
    const [replanned] = await this.planRows([{ row, input }]);
    if (replanned!.confirmationHash !== confirmationHash) {
      throw new UsecaseError("CONFIRMATION_CHANGED");
    }
    const outcome = await commitPlannedMonth<CsvCommitData<MonthlyEvaluationSettingCsvResult>>(
      this.deps,
      {
        actorId,
        requestId,
        request,
        planned: replanned!.planned,
        csvRowNumber: row,
        start: current === null,
        resultOf: (committedAt, pending) =>
          csvCommitResultOf(current, {
            request,
            results: [{ row, firstLedgerEntryId: null, confirmationHash }],
            committedAt,
            ...pending,
          }),
        inputPending,
      },
    );
    if (outcome === "VERSION_CONFLICT" || outcome === "MONTHLY_EVALUATION_IN_PROGRESS") {
      throw csvRowFailureOf(
        [
          {
            row,
            ...(outcome === "VERSION_CONFLICT" ? { field: "expectedVersion" } : {}),
            code: outcome,
            message: "Check the latest monthly evaluation setting and try again.",
          },
        ],
        "COMMIT",
      );
    }
    return outcome;
  }
}
