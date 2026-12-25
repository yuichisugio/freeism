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
import type { ExchangeRepository } from "../ports/exchange-repository";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  type EvaluatedExchange,
  type ExchangeRequest,
  type ExchangeView,
  planExchange,
} from "./plan-exchange";

/**
 * 確定した交換の応答と、再送に返す結果の本文。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1meexchanges
 */
export type ExchangeResultData = ExchangeView & { firstLedgerEntryId: string; createdAt: string };

/**
 * 確定の、計算し直しを含む試行の回数。
 */
const COMMIT_ATTEMPTS = 2;

/**
 * 確認した内容で、本人の交換を確定する。
 * 現在の状態で計算し直した確認項目が`validationHash`と違えば`CONFIRMATION_CHANGED`、交換できなくなっていればその理由のエラーとする。
 * 読んだ後に口座・評価軸・倍率が変わってbatchが取り消されたら、読み直して1回だけ確定し直す。
 * 同じキーの再送には保存した結果を返し、監査ログを重ねて記録しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1meexchanges
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 * @see ../../http/routes/exchange-routes.worker.test.ts
 */
export async function createExchange(
  deps: {
    exchanges: ExchangeRepository;
    idempotency: IdempotencyDependencies;
    logWriter: LogWriter;
    clock: () => number;
  },
  {
    userId,
    request,
    validationHash,
    idempotentRequest,
    audit,
  }: {
    userId: string;
    request: ExchangeRequest;
    validationHash: string;
    idempotentRequest: IdempotentRequest;
    audit: AuditContext & { requestId: string };
  },
): Promise<IdempotencyResult<ExchangeResultData>> {
  return executeIdempotently(deps.idempotency, idempotentRequest, {
    execute: () =>
      runAudited(
        deps.logWriter,
        { ...audit, operation: "createExchange", resourceType: "EXCHANGE" },
        async () => {
          for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt += 1) {
            const planned = await planExchange(deps.exchanges, { userId, request });
            if (planned.validationHash !== validationHash) {
              throw new UsecaseError("CONFIRMATION_CHANGED");
            }
            const committedAt = deps.clock();
            const entries = ledgerEntriesOf(planned, {
              userId,
              request,
              requestId: audit.requestId,
              committedAt,
            });
            const [debit] = entries;
            const result = createIdempotencyResult<ExchangeResultData>({
              scope: idempotentRequest.scope,
              requestHash: idempotentRequest.requestHash,
              status: 201,
              resultId: debit.id,
              data: {
                ...planned.view,
                firstLedgerEntryId: debit.id,
                createdAt: toRfc3339(committedAt),
              },
              committedAt,
              followUpPending: false,
              inputPending: false,
            });
            const outcome = await deps.exchanges.commit({
              committedAt,
              entries,
              accountWrites: planned.accountWrites,
              criterionVersions: [planned.criteria.source, planned.criteria.target],
              rates: [planned.rate],
              result,
              start: true,
            });
            if (outcome === "COMMITTED") return result;
            if (outcome === "DUPLICATE_INPUT") break;
          }
          // 前提の変更が続いたか、同じキーの要求が先に確定したため、確定せずに共通のエラー処理へ任せる。
          throw new Error("The exchange was not committed.");
        },
      ),
  });
}

// --------------------------------------------------

/**
 * 計算した交換を、交換元の引き落としの初回行と交換先の加算行にする。
 * 両行とも本人へ確定の時刻で帰属させ、累計評価額へ反映しない。
 * 入力の基準と入力額・操作者・通信IDは、初回行へ保存する。
 * CSVの行は、確定要求の`Idempotency-Key`とCSVの行番号も初回行へ保存する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export function ledgerEntriesOf(
  { quote }: Pick<EvaluatedExchange, "quote">,
  {
    userId,
    request,
    requestId,
    committedAt,
    csvInput,
  }: {
    userId: string;
    request: ExchangeRequest;
    requestId: string;
    committedAt: number;
    csvInput?: { idempotencyKey: string; inputRowNumber: number };
  },
): [NewLedgerEntry, NewLedgerEntry] {
  const debitId = createPrefixedId("ledger");
  const creditId = createPrefixedId("ledger");
  const common = {
    affectsEvaluationTotal: false,
    originLedgerEntryId: debitId,
    recipientKey: recipientKeyOf({ type: "USER", userId }),
    userId,
    receivedAt: committedAt,
  };
  return [
    {
      ...common,
      id: debitId,
      entryType: "EXCHANGE_DEBIT",
      evaluationCriterionId: request.sourceEvaluationCriterionId,
      deltaAmount: quote.consumedAmount.negated(),
      targetLedgerEntryId: debitId,
      actorUserId: userId,
      requestId,
      exchangeAmountBasis: request.input.basis,
      exchangeInputAmount: request.input.amount,
      ...csvInput,
    },
    {
      ...common,
      id: creditId,
      entryType: "EXCHANGE_CREDIT",
      evaluationCriterionId: request.targetEvaluationCriterionId,
      deltaAmount: quote.receivedAmount,
      targetLedgerEntryId: creditId,
    },
  ];
}
