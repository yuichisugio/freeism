import {
  type IdempotencyResult,
  withoutFollowUp,
} from "../../domain/idempotency/idempotency-result";
import { formatAmount } from "../../domain/money/amount";
import type { IdempotentRequest } from "../idempotency/execute-idempotently";
import type { AuditContext } from "../ports/log-writer";
import type { TransferRepository, TransferState } from "../ports/transfer-repository";
import { ledgerEntriesOf } from "../transfers/create-transfer";
import {
  confirmationOf,
  type EvaluatedTransfer,
  evaluateTransfer,
  type TransferRequest,
  type TransferView,
} from "../transfers/plan-transfer";
import {
  type CommittedCsvUnit,
  CSV_UNIT_MAX_ROWS,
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
 * 1単位の確定の、状態の読み出しとbatchの呼び出し回数。
 */
const UNIT_D1_CALLS = 2;

/**
 * 1単位の確定の、口座・評価軸・宛先・設定の競合での試行の回数。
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
 * 譲渡のCSVを、行順に確定の単位ごとに確定する。
 * 自動分配の設定のない宛先への行は100行までを1単位にまとめ、設定のある宛先への行はその行で単位を閉じる。
 * その行の受取人の自動分配は、冪等な実行が次の単位より先に同じ要求の中で進める。
 * 各単位は確定の直前に読み直して記載順に計算し直し、確認値が変われば`CONFIRMATION_CHANGED`とする。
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
  const state = await transfers.readStateForRows({
    senderId,
    targets: rows.map(({ input }) => input),
  });
  return planTransferRowsFrom(state, { senderId, rows, phase });
}

/**
 * 読んだ状態から、各行を記載順に計算する。
 */
function planTransferRowsFrom(
  state: TransferState,
  {
    senderId,
    rows,
    phase,
  }: { senderId: string; rows: readonly CsvRow<TransferRequest>[]; phase: "PREVIEW" | "COMMIT" },
): Promise<PlannedTransferRow[]> {
  return planAccountRowsInOrder({
    rows,
    state,
    evaluate: (current, input) => evaluateTransfer(current, senderId, input),
    confirmationOf: (_input, { view }) => confirmationOf(view),
    phase,
  });
}

/**
 * 譲渡のCSVの行を、確定の単位ごとに、各行の2行の履歴・口座・冪等性の結果・受取人の分配の続きの1回のbatchで確定する。
 * 確定の直前に、単位の候補の100行の状態と、宛先の自動分配の設定の有無を1回で読み直す。
 * 確定の時刻で有効な自動分配の設定を持つ宛先への行（分配を始める行）はその行で単位を閉じ、それ以外の行は100行までまとめる。
 * 単位の行を記載順に計算し直し、確認値が計画と変われば`CONFIRMATION_CHANGED`とする。
 * 口座・評価軸・宛先の競合と、分配を始めない行の宛先の設定が読んだ後に有効になった場合は、1回だけ読み直して単位を切り直す。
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

  async commitUnit(
    planned: readonly PlannedTransferRow[],
    current: IdempotencyResult<CsvCommitData<TransferCsvResult>> | null,
  ): Promise<CommittedCsvUnit<TransferCsvResult> | null> {
    const { transfers, clock, idempotency } = this.deps;
    const { senderId, request, requestId } = this.context;
    for (let attempt = 0; attempt < UNIT_COMMIT_ATTEMPTS; attempt += 1) {
      if (attempt > 0 && idempotency.followUps.budget.remainingCalls() < UNIT_D1_CALLS) {
        return null;
      }
      const state = await transfers.readUnitStateForRows({
        senderId,
        targets: planned.slice(0, CSV_UNIT_MAX_ROWS).map(({ request: transfer }) => transfer),
        at: clock(),
      });
      const distributes = ({ request: transfer }: PlannedTransferRow) =>
        state.distributingRecipientIds.has(transfer.recipientUserId);
      const { unit, rest } = takeRowsUntil(planned, distributes);
      const { rows, accountWrites } = await replanAccountUnit(unit, (unitRows) =>
        planTransferRowsFrom(state, { senderId, rows: unitRows, phase: "COMMIT" }),
      );
      const committedAt = clock();
      const entriesOfRows = rows.map(({ row, request: transfer }) =>
        ledgerEntriesOf({
          senderId,
          request: transfer,
          requestId,
          committedAt,
          csvInput: { idempotencyKey: request.scope.idempotencyKey, inputRowNumber: row },
        }),
      );
      const last = unit.at(-1)!;
      const distributingOrigin = distributes(last)
        ? {
            ledgerEntryId: entriesOfRows.at(-1)![0].id,
            recipientUserId: last.request.recipientUserId,
          }
        : null;
      // 受取人に確定の時刻で自動分配の設定がなければ、保存先が続きを登録せずに同じ確定で続きを終える。
      const result = csvCommitResultOf(current, {
        request,
        results: rows.map(({ row, confirmationHash }, index) => ({
          row,
          firstLedgerEntryId: entriesOfRows[index]![0].id,
          confirmationHash,
        })),
        committedAt,
        followUpPending: distributingOrigin !== null,
        inputPending: rest.length > 0,
      });
      const outcome = await transfers.commit({
        committedAt,
        entries: entriesOfRows.flat(),
        accountWrites,
        criteria: uniqueBy(
          rows.map(({ evaluated }) => evaluated.criterion),
          ({ id }) => id,
        ),
        recipientUserIds: [
          ...new Set(unit.map(({ request: transfer }) => transfer.recipientUserId)),
        ],
        distributingOrigin,
        result,
        start: current === null,
      });
      if (outcome === "COMMITTED") return { result, rowCount: unit.length };
      if (outcome === "COMMITTED_WITHOUT_FOLLOW_UP") {
        return { result: withoutFollowUp(result), rowCount: unit.length };
      }
      if (outcome === "DUPLICATE_INPUT") return null;
    }
    return null;
  }
}
