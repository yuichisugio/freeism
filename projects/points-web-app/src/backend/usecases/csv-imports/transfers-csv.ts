import {
  type IdempotencyResult,
  withoutFollowUp,
} from "../../domain/idempotency/idempotency-result";
import { formatAmount } from "../../domain/money/amount";
import type { IdempotentRequest } from "../idempotency/execute-idempotently";
import type { AuditContext } from "../ports/log-writer";
import type { TransferRepository } from "../ports/transfer-repository";
import { ledgerEntriesOf } from "../transfers/create-transfer";
import {
  confirmationOf,
  type EvaluatedTransfer,
  evaluateTransfer,
  type TransferRequest,
  type TransferView,
} from "../transfers/plan-transfer";
import { UsecaseError } from "../usecase-error";
import {
  type CsvRowCommitDependencies,
  type CsvRowCommitter,
  commitCsvRows,
  type PlannedAccountRow,
  planAccountRowsInOrder,
  takeFirstRow,
} from "./commit-csv-rows";
import {
  type CsvCommitData,
  csvCommitResultOf,
  type CsvRow,
  type CsvRowPreview,
  csvRowFailureOf,
  csvRowPreviewOf,
  type CsvRowResult,
  evaluateCsvRow,
  rowHash,
} from "./csv-import";

/**
 * 譲渡のCSVの、確認画面に表示する行。
 * 項目は、フォームの譲渡の確認と同じとし、`balanceAfter`はその行までを確定した後の送信者の残高とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 */
export type TransferCsvView = TransferView & { row: number };

/**
 * 譲渡のCSVの、確定した行の結果。
 */
export interface TransferCsvResult extends CsvRowResult {
  firstLedgerEntryId: string;
}

/**
 * 譲渡のCSVの確定が使う依存。
 */
export interface TransferCsvCommitDependencies extends CsvRowCommitDependencies {
  transfers: TransferRepository;
  clock: () => number;
}

/**
 * 計画した譲渡の1行。
 */
type PlannedTransferRow = PlannedAccountRow<TransferRequest, EvaluatedTransfer>;

/**
 * 1行の確定の、状態の読み出しとbatchの呼び出し回数。
 */
const UNIT_D1_CALLS = 2;

/**
 * 1行の確定の、口座・評価軸・宛先の競合での試行の回数。
 */
const UNIT_COMMIT_ATTEMPTS = 2;

/**
 * 譲渡のCSVの全行を記載順に計算し、確認画面の結果を返す。
 * 何も保存しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 * @see ../../http/routes/csv-import-transfers.worker.test.ts
 */
export async function previewTransfersCsv(
  { transfers }: { transfers: Pick<TransferRepository, "readStateForRows"> },
  { senderId, rows }: { senderId: string; rows: readonly CsvRow<TransferRequest>[] },
): Promise<CsvRowPreview<TransferCsvView>> {
  const planned = await planTransferRows(transfers, { senderId, rows, phase: "PREVIEW" });
  return csvRowPreviewOf(
    planned.map(({ row, confirmationHash, request, evaluated: { view } }) => ({
      row,
      confirmationHash,
      view: { row, ...view },
      amounts: [
        { evaluationCriterionId: request.evaluationCriterionId, amount: request.amount.negated() },
      ],
      // 同じ評価軸・額・宛先の行を同じ内容とする。
      duplicate: {
        key: JSON.stringify([
          request.evaluationCriterionId,
          formatAmount(request.amount),
          request.recipientUserId,
        ]),
        amount: request.amount,
      },
    })),
  );
}

/**
 * 譲渡のCSVを、行順に1行ずつ確定する。
 * 各行の受取人の自動分配は、冪等な実行が次の行より先に同じ要求の中で進める。
 * 各行は確定の直前に読み直して計算し直し、確認値が変われば`CONFIRMATION_CHANGED`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 * @see ../../http/routes/csv-import-transfers.worker.test.ts
 */
export function commitTransfersCsv(
  deps: TransferCsvCommitDependencies,
  {
    senderId,
    rows,
    validationHash,
    request,
    audit,
  }: {
    senderId: string;
    rows: readonly CsvRow<TransferRequest>[];
    validationHash: string;
    request: IdempotentRequest;
    audit: AuditContext & { requestId: string };
  },
): Promise<IdempotencyResult<CsvCommitData<TransferCsvResult>>> {
  return commitCsvRows(
    deps,
    new TransferRowCommitter(deps, { senderId, request, requestId: audit.requestId }),
    {
      rows,
      validationHash,
      request,
      audit: { ...audit, operation: "commitTransfersCsv", resourceType: "TRANSFER" },
    },
  );
}

// --------------------------------------------------

/**
 * 全行の状態を1回で読み、各行を記載順に計算する。
 */
async function planTransferRows(
  transfers: Pick<TransferRepository, "readStateForRows">,
  {
    senderId,
    rows,
    phase,
  }: { senderId: string; rows: readonly CsvRow<TransferRequest>[]; phase: "PREVIEW" | "COMMIT" },
): Promise<PlannedTransferRow[]> {
  return planAccountRowsInOrder({
    rows,
    state: await transfers.readStateForRows({ senderId, targets: rows.map(({ input }) => input) }),
    evaluate: (state, input) => evaluateTransfer(state, senderId, input),
    confirmationOf: (_input, { view }) => confirmationOf(view),
    phase,
  });
}

/**
 * 譲渡のCSVの行を、1行を1単位として、2行の履歴・口座・冪等性の結果・受取人の分配の続きの1回のbatchで確定する。
 * 確定の直前に状態を読み直して計算し直し、確認値が計画と変われば`CONFIRMATION_CHANGED`とし、口座・評価軸・宛先の競合は1回だけ試し直す。
 */
class TransferRowCommitter implements CsvRowCommitter<
  TransferRequest,
  PlannedTransferRow,
  TransferCsvResult
> {
  readonly planningCalls = 1;
  readonly unitCalls = UNIT_D1_CALLS * UNIT_COMMIT_ATTEMPTS;

  constructor(
    private readonly deps: TransferCsvCommitDependencies,
    private readonly context: { senderId: string; request: IdempotentRequest; requestId: string },
  ) {}

  hasCommittedRows(): Promise<boolean> {
    return this.deps.transfers.hasInputRows(
      this.context.senderId,
      this.context.request.scope.idempotencyKey,
    );
  }

  planRows(rows: readonly CsvRow<TransferRequest>[]): Promise<PlannedTransferRow[]> {
    return planTransferRows(this.deps.transfers, {
      senderId: this.context.senderId,
      rows,
      phase: "COMMIT",
    });
  }

  takeUnit(planned: readonly PlannedTransferRow[]) {
    return takeFirstRow(planned);
  }

  async commitUnit(
    [planned]: readonly PlannedTransferRow[],
    current: IdempotencyResult<CsvCommitData<TransferCsvResult>> | null,
    inputPending: boolean,
  ): Promise<IdempotencyResult<CsvCommitData<TransferCsvResult>> | null> {
    const { transfers, clock, idempotency } = this.deps;
    const { senderId, request, requestId } = this.context;
    const { row, request: transfer, confirmationHash } = planned!;
    for (let attempt = 0; attempt < UNIT_COMMIT_ATTEMPTS; attempt += 1) {
      if (attempt > 0 && idempotency.followUps.budget.remainingCalls() < UNIT_D1_CALLS) {
        return null;
      }
      const state = await transfers.readStateForRows({ senderId, targets: [transfer] });
      const evaluated = evaluateCsvRow(row, () => evaluateTransfer(state, senderId, transfer));
      if (Array.isArray(evaluated)) throw csvRowFailureOf(evaluated, "COMMIT");
      if ((await rowHash(confirmationOf(evaluated.view))) !== confirmationHash) {
        throw new UsecaseError("CONFIRMATION_CHANGED");
      }
      const committedAt = clock();
      const entries = ledgerEntriesOf({
        senderId,
        request: transfer,
        requestId,
        committedAt,
        csvInput: { idempotencyKey: request.scope.idempotencyKey, inputRowNumber: row },
      });
      // 受取人に自動分配の設定がなければ、保存先が続きを登録せずに同じ確定で続きを終える。
      const result = csvCommitResultOf(current, {
        request,
        results: [{ row, firstLedgerEntryId: entries[0].id, confirmationHash }],
        committedAt,
        followUpPending: true,
        inputPending,
      });
      const outcome = await transfers.commit({
        committedAt,
        entries,
        accountWrites: evaluated.accountWrites,
        criterion: evaluated.criterion,
        recipientUserId: transfer.recipientUserId,
        result,
        start: current === null,
      });
      if (outcome === "COMMITTED") return result;
      if (outcome === "COMMITTED_WITHOUT_FOLLOW_UP") return withoutFollowUp(result);
      if (outcome === "DUPLICATE_INPUT") return null;
    }
    return null;
  }
}
