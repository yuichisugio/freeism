import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import { pairKeyOf } from "../../domain/exchange-rates/exchange-rate";
import { formatAmount } from "../../domain/money/amount";
import { ledgerEntriesOf } from "../exchanges/create-exchange";
import {
  confirmationOf,
  type EvaluatedExchange,
  evaluateExchange,
  type ExchangeRequest,
  type ExchangeView,
} from "../exchanges/plan-exchange";
import type { IdempotentRequest } from "../idempotency/execute-idempotently";
import type { ExchangeRepository, ExchangeState } from "../ports/exchange-repository";
import type { AuditContext } from "../ports/log-writer";
import {
  type CommittedCsvUnit,
  type CsvRowCommitDependencies,
  type CsvRowCommitter,
  commitCsvRows,
  type PlannedAccountRow,
  planAccountRowsInOrder,
  replanAccountUnit,
  takeRowsUntil,
  uniqueBy,
} from "./commit-csv-rows";
import {
  type CsvCommitData,
  csvCommitResultOf,
  type CsvRow,
  type CsvRowPreview,
  csvRowPreviewOf,
  type CsvRowResult,
} from "./csv-import";

/**
 * 交換のCSVの、確認画面に表示する行。
 * 項目は、フォームの交換の確認と同じ計算項目とし、交換後の残高はその行までを確定した後の値とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
export type ExchangeCsvView = ExchangeView & { row: number };

/**
 * 交換のCSVの、確定した行の結果。
 */
export interface ExchangeCsvResult extends CsvRowResult {
  firstLedgerEntryId: string;
}

/**
 * 交換のCSVの確定が使う依存。
 */
export interface ExchangeCsvCommitDependencies extends CsvRowCommitDependencies {
  exchanges: ExchangeRepository;
  clock: () => number;
}

/**
 * 計画した交換の1行。
 */
type PlannedExchangeRow = PlannedAccountRow<ExchangeRequest, EvaluatedExchange>;

/**
 * 1単位の確定の、状態の読み出しとbatchの呼び出し回数。
 */
const UNIT_D1_CALLS = 2;

/**
 * 1単位の確定の、口座・評価軸・倍率の競合での試行の回数。
 */
const UNIT_COMMIT_ATTEMPTS = 2;

/**
 * 交換のCSVの全行を記載順に計算し、確認画面の結果を返す。
 * 先の行で受け取ったポイントは、後の行の交換に使える。
 * 何も保存しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 * @see ../../http/routes/csv-import-exchanges.worker.test.ts
 */
export async function previewExchangesCsv(
  { exchanges }: { exchanges: Pick<ExchangeRepository, "readStateForRows"> },
  { userId, rows }: { userId: string; rows: readonly CsvRow<ExchangeRequest>[] },
): Promise<CsvRowPreview<ExchangeCsvView>> {
  const planned = await planExchangeRows(exchanges, { userId, rows, phase: "PREVIEW" });
  return csvRowPreviewOf(
    planned.map(({ row, confirmationHash, request, evaluated: { view, quote } }) => ({
      row,
      confirmationHash,
      view: { row, ...view },
      amounts: [
        {
          evaluationCriterionId: request.sourceEvaluationCriterionId,
          amount: quote.consumedAmount.negated(),
        },
        {
          evaluationCriterionId: request.targetEvaluationCriterionId,
          amount: quote.receivedAmount,
        },
      ],
      // 同じ方向・基準・入力額の行を同じ内容とし、組の合計は入力額の合計とする。
      duplicate: {
        key: JSON.stringify([
          request.sourceEvaluationCriterionId,
          request.targetEvaluationCriterionId,
          request.input.basis,
          formatAmount(request.input.amount),
        ]),
        amount: request.input.amount,
      },
    })),
  );
}

/**
 * 交換のCSVを、行順に100行までの単位ごとに確定する。
 * 各単位は確定の直前に読み直して記載順に計算し直し、確認値が変われば`CONFIRMATION_CHANGED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 * @see ../../http/routes/csv-import-exchanges.worker.test.ts
 */
export function commitExchangesCsv(
  deps: ExchangeCsvCommitDependencies,
  {
    userId,
    rows,
    validationHash,
    request,
    audit,
  }: {
    userId: string;
    rows: readonly CsvRow<ExchangeRequest>[];
    validationHash: string;
    request: IdempotentRequest;
    audit: AuditContext & { requestId: string };
  },
): Promise<IdempotencyResult<CsvCommitData<ExchangeCsvResult>>> {
  return commitCsvRows(
    deps,
    new ExchangeRowCommitter(deps, { userId, request, requestId: audit.requestId }),
    {
      rows,
      validationHash,
      request,
      audit: { ...audit, operation: "commitExchangesCsv", resourceType: "EXCHANGE" },
    },
  );
}

// --------------------------------------------------

/**
 * 全行の状態を1回で読み、各行を記載順に計算する。
 */
async function planExchangeRows(
  exchanges: Pick<ExchangeRepository, "readStateForRows">,
  {
    userId,
    rows,
    phase,
  }: { userId: string; rows: readonly CsvRow<ExchangeRequest>[]; phase: "PREVIEW" | "COMMIT" },
): Promise<PlannedExchangeRow[]> {
  const state = await exchanges.readStateForRows({ userId, pairs: rows.map(({ input }) => input) });
  return planExchangeRowsFrom(state, { userId, rows, phase });
}

/**
 * 読んだ状態から、各行を記載順に計算する。
 */
function planExchangeRowsFrom(
  state: ExchangeState,
  {
    userId,
    rows,
    phase,
  }: { userId: string; rows: readonly CsvRow<ExchangeRequest>[]; phase: "PREVIEW" | "COMMIT" },
): Promise<PlannedExchangeRow[]> {
  return planAccountRowsInOrder({
    rows,
    state,
    evaluate: (current, input) => evaluateExchange(current, userId, input),
    confirmationOf: (input, { view }) => confirmationOf(input, view),
    phase,
  });
}

/**
 * 交換のCSVの行を、100行までを1単位として、各行の2行の履歴・口座・冪等性の結果の1回のbatchで確定する。
 * 交換は自動分配を始めないため、単位を行の内容で閉じない。
 * 確定の直前に単位の行の状態を読み直して記載順に計算し直し、確認値が計画と変われば`CONFIRMATION_CHANGED`とし、口座・評価軸・倍率の競合は1回だけ試し直す。
 */
class ExchangeRowCommitter implements CsvRowCommitter<
  ExchangeRequest,
  PlannedExchangeRow,
  ExchangeCsvResult
> {
  readonly planningCalls = 1;
  readonly unitCalls = UNIT_D1_CALLS * UNIT_COMMIT_ATTEMPTS;

  constructor(
    private readonly deps: ExchangeCsvCommitDependencies,
    private readonly context: { userId: string; request: IdempotentRequest; requestId: string },
  ) {}

  hasCommittedRows(): Promise<boolean> {
    return this.deps.exchanges.hasInputRows(
      this.context.userId,
      this.context.request.scope.idempotencyKey,
    );
  }

  planRows(rows: readonly CsvRow<ExchangeRequest>[]): Promise<PlannedExchangeRow[]> {
    return planExchangeRows(this.deps.exchanges, {
      userId: this.context.userId,
      rows,
      phase: "COMMIT",
    });
  }

  async commitUnit(
    planned: readonly PlannedExchangeRow[],
    current: IdempotencyResult<CsvCommitData<ExchangeCsvResult>> | null,
  ): Promise<CommittedCsvUnit<ExchangeCsvResult> | null> {
    const { exchanges, clock, idempotency } = this.deps;
    const { userId, request, requestId } = this.context;
    const { unit, rest } = takeRowsUntil(planned);
    for (let attempt = 0; attempt < UNIT_COMMIT_ATTEMPTS; attempt += 1) {
      if (attempt > 0 && idempotency.followUps.budget.remainingCalls() < UNIT_D1_CALLS) {
        return null;
      }
      const state = await exchanges.readStateForRows({
        userId,
        pairs: unit.map(({ request: exchange }) => exchange),
      });
      const { rows, accountWrites } = await replanAccountUnit(unit, (unitRows) =>
        planExchangeRowsFrom(state, { userId, rows: unitRows, phase: "COMMIT" }),
      );
      const committedAt = clock();
      const entriesOfRows = rows.map(({ row, request: exchange, evaluated }) =>
        ledgerEntriesOf(evaluated, {
          userId,
          request: exchange,
          requestId,
          committedAt,
          csvInput: { idempotencyKey: request.scope.idempotencyKey, inputRowNumber: row },
        }),
      );
      const result = csvCommitResultOf(current, {
        request,
        results: rows.map(({ row, confirmationHash }, index) => ({
          row,
          firstLedgerEntryId: entriesOfRows[index]![0].id,
          confirmationHash,
        })),
        committedAt,
        followUpPending: false,
        inputPending: rest.length > 0,
      });
      const evaluated = rows.map((row) => row.evaluated);
      const outcome = await exchanges.commit({
        committedAt,
        entries: entriesOfRows.flat(),
        accountWrites,
        criterionVersions: uniqueBy(
          evaluated.flatMap(({ criteria }) => [criteria.source, criteria.target]),
          ({ id }) => id,
        ),
        rates: uniqueBy(
          evaluated.map(({ rate }) => rate),
          pairKeyOf,
        ),
        result,
        start: current === null,
      });
      if (outcome === "COMMITTED") return { result, rowCount: unit.length };
      if (outcome === "DUPLICATE_INPUT") return null;
    }
    return null;
  }
}
