import {
  confirmationOf,
  type DirectEvaluationInput,
  type PlannedDirectEvaluation,
} from "../../domain/direct-evaluations/direct-evaluation";
import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import { formatAmount } from "../../domain/money/amount";
import {
  type DirectEvaluationCommitDependencies,
  DirectEvaluationUnitCommitter,
  UNIT_COMMIT_MAX_D1_CALLS,
} from "../direct-evaluations/create-direct-evaluations";
import {
  type DirectEvaluationPlanningDependencies,
  planDirectEvaluations,
  PLANNING_D1_CALLS,
} from "../direct-evaluations/plan-direct-evaluations";
import {
  type DirectEvaluationPreviewEntry,
  previewEntryOf,
} from "../direct-evaluations/preview-direct-evaluations";
import type { IdempotentRequest } from "../idempotency/execute-idempotently";
import type { AuditContext } from "../ports/log-writer";
import { UsecaseError, type UsecaseFieldError } from "../usecase-error";
import {
  type CommittedCsvUnit,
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
  rowHash,
} from "./csv-import";

/**
 * 直接評価のCSVの1行の入力。
 * 行ごとに評価軸を持つ。
 */
export type DirectEvaluationCsvInput = DirectEvaluationInput & { evaluationCriterionId: string };

/**
 * 直接評価のCSVの、確認画面に表示する行。
 * 項目は、フォームの直接評価の確認の1件に、行番号と評価軸のIDを加えたものとする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
export type DirectEvaluationCsvView = DirectEvaluationPreviewEntry & {
  row: number;
  evaluationCriterionId: string;
};

/**
 * 直接評価のCSVの、確定した行の結果。
 */
export interface DirectEvaluationCsvResult extends CsvRowResult {
  firstLedgerEntryId: string;
}

/**
 * 直接評価のCSVの、全行での0から始まる位置を付けた入力。
 * 位置は、誤りの項目のパス（`entries.<位置>.<項目>`）に使い、経路が行番号と列名へ変える。
 */
type IndexedCsvInput = DirectEvaluationCsvInput & { index: number };

/**
 * 計画した直接評価の1行。
 */
type PlannedDirectEvaluationRow = PlannedDirectEvaluation & PlannedCsvRow;

/**
 * 直接評価のCSVの全行を、行ごとの評価軸の権限・金額・評価方式と宛先の照合まで検証し、確認画面の結果を返す。
 * 誤りは`entries.<全行での位置>.<項目>`の項目のパスで返す。
 * 何も保存しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 * @see ../../http/routes/csv-import-direct-evaluations.worker.test.ts
 */
export async function previewDirectEvaluationsCsv(
  deps: DirectEvaluationPlanningDependencies,
  { actorId, rows }: { actorId: string; rows: readonly CsvRow<DirectEvaluationCsvInput>[] },
): Promise<CsvRowPreview<DirectEvaluationCsvView>> {
  const planned = await planDirectEvaluationRows(deps, {
    actorId,
    rows: indexedRowsOf(rows),
    phase: "PREVIEW",
  });
  return csvRowPreviewOf(
    planned.map((entry) => {
      const confirmation = previewEntryOf(confirmationOf(entry));
      const { row, confirmationHash, evaluationCriterionId, amount } = entry;
      return {
        row,
        confirmationHash,
        view: { row, evaluationCriterionId, ...confirmation },
        amounts: [{ evaluationCriterionId, amount }],
        // 同じ人物・評価軸・評価対象月への同額の評価を同じ内容とする。
        duplicate: {
          key: JSON.stringify([
            entry.recipientKey,
            evaluationCriterionId,
            entry.evaluationMonth,
            formatAmount(amount),
          ]),
          amount,
        },
      };
    }),
  );
}

/**
 * 直接評価のCSVを、行順に確定の単位ごとに確定する。
 * 分配を始めない行は100行までを1単位にまとめ、分配を始める行（自動分配の設定のある本人への正の即時受領）はその1行で単位を閉じて、分配を次の単位より先に終える。
 * 誤りは`entries.<全行での位置>.<項目>`の項目のパスで返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 * @see ../../http/routes/csv-import-direct-evaluations.worker.test.ts
 */
export function commitDirectEvaluationsCsv(
  deps: DirectEvaluationCommitDependencies,
  {
    actorId,
    rows,
    validationHash,
    request,
    audit,
  }: {
    actorId: string;
    rows: readonly CsvRow<DirectEvaluationCsvInput>[];
    validationHash: string;
    request: IdempotentRequest;
    audit: AuditContext & { requestId: string };
  },
): Promise<IdempotencyResult<CsvCommitData<DirectEvaluationCsvResult>>> {
  return commitCsvRows(
    deps,
    new DirectEvaluationRowCommitter(deps, { actorId, request, requestId: audit.requestId }),
    {
      rows: indexedRowsOf(rows),
      validationHash,
      request,
      audit: {
        ...audit,
        operation: "commitDirectEvaluationsCsv",
        resourceType: "DIRECT_EVALUATION",
      },
    },
  );
}

// --------------------------------------------------

/**
 * 各行の入力に、全行での位置を付ける。
 */
function indexedRowsOf(
  rows: readonly CsvRow<DirectEvaluationCsvInput>[],
): CsvRow<IndexedCsvInput>[] {
  return rows.map(({ row, input }, index) => ({ row, input: { ...input, index } }));
}

/**
 * 行を計画し、行の確認値を付ける。
 * 件ごとの誤りと照合で止めた件は、項目のパスを保ったまま件ごとの誤りにし、最上位のコードを検証・確定の優先の順で決める。
 */
async function planDirectEvaluationRows(
  deps: DirectEvaluationPlanningDependencies,
  {
    actorId,
    rows,
    phase,
  }: { actorId: string; rows: readonly CsvRow<IndexedCsvInput>[]; phase: "PREVIEW" | "COMMIT" },
): Promise<PlannedDirectEvaluationRow[]> {
  const rowOf = new Map(rows.map(({ row, input }) => [input.index, row]));
  let planned: PlannedDirectEvaluation[];
  try {
    planned = await planDirectEvaluations(deps, {
      actorId,
      entries: rows.map(({ input: { index, evaluationCriterionId, ...input } }) => ({
        index,
        evaluationCriterionId,
        input,
      })),
    });
  } catch (error) {
    if (error instanceof UsecaseError) throw entryFailureOf(error, phase);
    throw error;
  }
  return Promise.all(
    planned.map(async (entry) => ({
      ...entry,
      row: rowOf.get(entry.index)!,
      confirmationHash: await rowHash({
        evaluationCriterionId: entry.evaluationCriterionId,
        ...confirmationOf(entry),
      }),
    })),
  );
}

/**
 * 件ごとの誤りと失敗した件の位置を、件ごとの誤りにまとめ、最上位のコードを`csvRowFailureOf()`の優先の順で決め直す。
 * 件に対応しない失敗（Accountsとのやり取りの失敗など）は、そのまま返す。
 */
function entryFailureOf(error: UsecaseError, phase: "PREVIEW" | "COMMIT"): UsecaseError {
  const { errors = [], itemIndexes = [], ...details } = error.details;
  const entryErrors: UsecaseFieldError[] = [
    ...errors,
    ...itemIndexes.map((index) => ({
      field: `entries.${index}`,
      code: error.code,
      message: "Fix this row and upload the file again.",
    })),
  ];
  if (entryErrors.length === 0) return error;
  return new UsecaseError(csvRowFailureOf(entryErrors, phase).code, {
    ...details,
    errors: entryErrors,
  });
}

/**
 * 直接評価のCSVの行を、確定の単位ごとに初回行・口座・冪等性の結果・続きの元取引の1回のbatchで確定する。
 * フォームと同じく、確定の直前には口座と受取人の自動分配の設定の有無だけを読み直し、確認値は照らさない。
 * 口座の競合・位置の逆転と、分配を始めない件の受取人の設定が読んだ後に有効になった場合は、1回だけ読み直して単位を切り直す。
 */
class DirectEvaluationRowCommitter implements CsvRowCommitter<
  IndexedCsvInput,
  PlannedDirectEvaluationRow,
  DirectEvaluationCsvResult
> {
  readonly planningCalls = PLANNING_D1_CALLS;
  readonly unitCalls = UNIT_COMMIT_MAX_D1_CALLS;
  private readonly unitCommitter: DirectEvaluationUnitCommitter<
    PlannedDirectEvaluationRow,
    CsvCommitData<DirectEvaluationCsvResult>
  >;

  constructor(
    private readonly deps: DirectEvaluationCommitDependencies,
    private readonly context: { actorId: string; request: IdempotentRequest; requestId: string },
  ) {
    const { actorId, request, requestId } = context;
    this.unitCommitter = new DirectEvaluationUnitCommitter(deps, {
      actorId,
      requestId,
      idempotencyKey: request.scope.idempotencyKey,
      inputRowNumberOf: (entry) => entry.row,
      resultOf: (current, committed, pending) =>
        csvCommitResultOf(current, {
          request,
          results: committed.map(({ entry, firstLedgerEntryId }) => ({
            row: entry.row,
            firstLedgerEntryId,
            confirmationHash: entry.confirmationHash,
          })),
          ...pending,
        }),
    });
  }

  hasCommittedRows(): Promise<boolean> {
    return this.deps.directEvaluations.hasInputRows(
      this.context.actorId,
      this.context.request.scope.idempotencyKey,
    );
  }

  planRows(rows: readonly CsvRow<IndexedCsvInput>[]): Promise<PlannedDirectEvaluationRow[]> {
    return planDirectEvaluationRows(this.deps, {
      actorId: this.context.actorId,
      rows,
      phase: "COMMIT",
    });
  }

  async commitUnit(
    planned: readonly PlannedDirectEvaluationRow[],
    current: IdempotencyResult<CsvCommitData<DirectEvaluationCsvResult>> | null,
  ): Promise<CommittedCsvUnit<DirectEvaluationCsvResult> | null> {
    const committed = await this.unitCommitter.commitUnit(planned, current);
    return committed === null ? null : { result: committed.result, rowCount: committed.entryCount };
  }
}
