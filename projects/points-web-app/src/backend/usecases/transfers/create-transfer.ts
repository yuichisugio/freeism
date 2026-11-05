import { recipientKeyOf } from "../../domain/distribution/recipient-key";
import {
  createIdempotencyResult,
  type IdempotencyResult,
} from "../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import type { NewLedgerEntry } from "../../domain/points/point-ledger-entry";
import { toRfc3339 } from "../../domain/time/rfc3339";
import {
  executeIdempotently,
  type IdempotencyDependencies,
  type IdempotentRequest,
} from "../idempotency/execute-idempotently";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import type { TransferRepository } from "../ports/transfer-repository";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import { planTransfer, type TransferRequest } from "./plan-transfer";

/**
 * 確定した譲渡の応答と、再送に返す結果の本文。
 * 受取人の自動分配の進み具合は含めない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1metransfers
 */
export interface TransferResultData {
  firstLedgerEntryId: string;
  evaluationCriterionId: string;
  amount: string;
  balanceAfter: string;
  recipientUserId: string;
  createdAt: string;
}

/**
 * 確定の、計算し直しを含む試行の回数。
 */
const COMMIT_ATTEMPTS = 2;

/**
 * 確認した内容で、本人の譲渡を確定し、受取人の自動分配を同じ要求の中で予算まで進める。
 * 現在の状態で計算し直した確認項目が`validationHash`と違えば`CONFIRMATION_CHANGED`、譲渡できなくなっていればその理由のエラーとする。
 * 読んだ後に口座・評価軸・宛先の利用状態が変わってbatchが取り消されたら、読み直して1回だけ確定し直す。
 * 予算の手前で止めた分配の続きは、日次Cronと同じキーの再送が進める。
 * 同じキーの再送には保存した結果を返し、監査ログを重ねて記録しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1metransfers
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../http/routes/transfer-routes.worker.test.ts
 */
export async function createTransfer(
  deps: {
    transfers: TransferRepository;
    idempotency: IdempotencyDependencies;
    logWriter: LogWriter;
    clock: () => number;
  },
  {
    senderId,
    request,
    validationHash,
    idempotentRequest,
    audit,
  }: {
    senderId: string;
    request: TransferRequest;
    validationHash: string;
    idempotentRequest: IdempotentRequest;
    audit: AuditContext & { requestId: string };
  },
): Promise<IdempotencyResult<TransferResultData>> {
  return executeIdempotently(deps.idempotency, idempotentRequest, {
    execute: () =>
      runAudited(
        deps.logWriter,
        { ...audit, operation: "createTransfer", resourceType: "TRANSFER" },
        async () => {
          for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt += 1) {
            const planned = await planTransfer(deps.transfers, { senderId, request });
            if (planned.validationHash !== validationHash) {
              throw new UsecaseError("CONFIRMATION_CHANGED");
            }
            const committedAt = deps.clock();
            const entries = ledgerEntriesOf({
              senderId,
              request,
              requestId: audit.requestId,
              committedAt,
            });
            const [debit] = entries;
            // 受取人に自動分配の設定がなければ、保存先が続きを登録せずに同じ確定で結果を完了にする。
            const result = createIdempotencyResult<TransferResultData>({
              scope: idempotentRequest.scope,
              requestHash: idempotentRequest.requestHash,
              status: 201,
              resultId: debit.id,
              data: {
                firstLedgerEntryId: debit.id,
                evaluationCriterionId: planned.view.evaluationCriterion.evaluationCriterionId,
                amount: planned.view.amount,
                balanceAfter: planned.view.balanceAfter,
                recipientUserId: planned.view.recipient.userId,
                createdAt: toRfc3339(committedAt),
              },
              committedAt,
              followUpPending: true,
              inputPending: false,
            });
            const outcome = await deps.transfers.commit({
              committedAt,
              entries,
              accountWrites: planned.accountWrites,
              criteria: [planned.criterion],
              recipientUserIds: [request.recipientUserId],
              distributingOrigin: {
                ledgerEntryId: debit.id,
                recipientUserId: request.recipientUserId,
              },
              result,
              start: true,
            });
            // 続きを登録しなかった結果は、冪等な実行が続きのないことを確かめて読み直す。
            if (outcome === "COMMITTED" || outcome === "COMMITTED_WITHOUT_FOLLOW_UP") return result;
            if (outcome === "DUPLICATE_INPUT") break;
          }
          // 前提の変更が続いたか、同じキーの要求が先に確定したため、確定せずに共通のエラー処理へ任せる。
          throw new Error("The transfer was not committed.");
        },
      ),
  });
}

// --------------------------------------------------

/**
 * 譲渡の要求を、送信者の引き落としの初回行と受取人の加算行にする。
 * 引き落としの行を元取引とし、受取人の加算行を分配の根とする。
 * 両行ともそれぞれの本人へ確定の時刻で帰属させ、累計評価額へ反映しない。
 * 操作者・通信IDは、初回行へ保存する。
 * CSVの行は、確定要求の`Idempotency-Key`とCSVの行番号も初回行へ保存する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export function ledgerEntriesOf({
  senderId,
  request,
  requestId,
  committedAt,
  csvInput,
}: {
  senderId: string;
  request: TransferRequest;
  requestId: string;
  committedAt: number;
  csvInput?: { idempotencyKey: string; inputRowNumber: number };
}): [NewLedgerEntry, NewLedgerEntry] {
  const debitId = createPrefixedId("ledger");
  const creditId = createPrefixedId("ledger");
  const common = {
    evaluationCriterionId: request.evaluationCriterionId,
    affectsEvaluationTotal: false,
    originLedgerEntryId: debitId,
    receivedAt: committedAt,
  };
  return [
    {
      ...common,
      id: debitId,
      entryType: "TRANSFER_DEBIT",
      deltaAmount: request.amount.negated(),
      targetLedgerEntryId: debitId,
      recipientKey: recipientKeyOf({ type: "USER", userId: senderId }),
      userId: senderId,
      actorUserId: senderId,
      requestId,
      ...csvInput,
    },
    {
      ...common,
      id: creditId,
      entryType: "TRANSFER_CREDIT",
      deltaAmount: request.amount,
      targetLedgerEntryId: creditId,
      recipientKey: recipientKeyOf({ type: "USER", userId: request.recipientUserId }),
      userId: request.recipientUserId,
    },
  ];
}
