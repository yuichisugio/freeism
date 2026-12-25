import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import {
  createIdempotencyResult,
  type IdempotencyResult,
  type IdempotencyScope,
} from "../../domain/idempotency/idempotency-result";
import {
  type AccountKey,
  accountKeyOf,
  type AccountRef,
} from "../../domain/points/point-account-plan";
import {
  judgeSettlement,
  normalizeSettlementWinners,
  planSettlementCommit,
  type SettlementJudgement,
  type SettlementWinner,
} from "../../domain/settlements/settlement";
import { toRfc3339 } from "../../domain/time/rfc3339";
import {
  executeIdempotently,
  type IdempotencyDependencies,
} from "../idempotency/execute-idempotently";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import type { SettlementReadRequest, SettlementRepository } from "../ports/settlement-repository";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";

/**
 * 確定した精算の応答と、再送に返す結果の本文。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1settlement-debits
 */
export interface SettlementResultData {
  status: "DEBITED";
  debitedAt: string;
}

/**
 * 確定の、読み直しを含む試行の回数。
 */
const COMMIT_ATTEMPTS = 2;

/**
 * Access Tokenを検証した全落札者の引き落としを、1回で確定する。
 * 再送は、呼び出し元のClient ID・`Idempotency-Key`の結果を、各落札者の支払名義と正規化した明細で照合し、同じなら保存した結果を返して監査ログを重ねない。
 * 結果がなければ、現在の評価軸・支払名義・同意・実残高で判定し、全員が条件を満たせば引き落とし・履歴・通知・結果を一括で確定する。
 * 読んだ後に前提が変わってbatchが取り消されたら、読み直して1回だけ確定し直す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#落札精算の引き落とし
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 * @see ../../http/routes/settlement-routes.worker.test.ts
 */
export async function debitPointSettlement(
  deps: {
    settlements: SettlementRepository;
    idempotency: IdempotencyDependencies;
    logWriter: LogWriter;
    clock: () => number;
  },
  {
    clientId,
    winners,
    idempotencyKey,
    audit,
  }: {
    clientId: string;
    winners: readonly SettlementWinner[];
    idempotencyKey: string;
    audit: AuditContext & { requestId: string };
  },
): Promise<IdempotencyResult<SettlementResultData>> {
  const scope: IdempotencyScope = {
    owner: { clientId },
    operation: "SETTLEMENT_DEBIT",
    idempotencyKey,
  };
  const requestHash = await hashCanonicalJson(normalizeSettlementWinners(winners));
  const readRequest = readRequestOf(clientId, winners);
  return executeIdempotently(
    deps.idempotency,
    { scope, requestHash, now: deps.clock() },
    {
      execute: () =>
        runAudited(
          deps.logWriter,
          { ...audit, operation: "debitPointSettlement", resourceType: "SETTLEMENT" },
          async () => {
            for (let attempt = 0; attempt < COMMIT_ATTEMPTS; attempt += 1) {
              const state = await deps.settlements.readState(readRequest);
              const judgement = judgeSettlement(winners, state);
              if (!judgement.ok) throw rejectionOf(judgement);
              const committedAt = deps.clock();
              const { entries, accountWrites } = planSettlementCommit(
                judgement.debits,
                state.accounts,
                { clientId, requestId: audit.requestId, committedAt },
              );
              const result = createIdempotencyResult<SettlementResultData>({
                scope,
                requestHash,
                status: 200,
                resultId: entries[0]?.id ?? null,
                data: { status: "DEBITED", debitedAt: toRfc3339(committedAt) },
                committedAt,
                followUpPending: false,
                inputPending: false,
              });
              const outcome = await deps.settlements.commit({
                ...readRequest,
                committedAt,
                entries,
                accountWrites,
                result,
              });
              if (outcome === "COMMITTED") return result;
              if (outcome === "DUPLICATE_RESULT") break;
            }
            // 前提の変更が続いたか、同じキーの要求が先に確定したため、確定せずに共通のエラー処理へ任せる。
            throw new Error("The settlement was not committed.");
          },
        ),
    },
  );
}

// --------------------------------------------------

/**
 * 精算の判定に読む、全評価軸・全支払名義・本人と評価軸の組を重複なく返す。
 */
function readRequestOf(
  clientId: string,
  winners: readonly SettlementWinner[],
): SettlementReadRequest {
  const accounts = new Map<AccountKey, AccountRef>();
  for (const { userId, components } of winners) {
    for (const { evaluationCriterionId } of components) {
      accounts.set(accountKeyOf(userId, evaluationCriterionId), { userId, evaluationCriterionId });
    }
  }
  const refs = [...accounts.values()];
  return {
    clientId,
    criterionIds: [...new Set(refs.map(({ evaluationCriterionId }) => evaluationCriterionId))],
    userIds: [...new Set(refs.map(({ userId }) => userId))],
    accounts: refs,
  };
}

/**
 * 判定の拒否を、ユースケースの失敗にする。
 */
function rejectionOf(judgement: Exclude<SettlementJudgement, { ok: true }>): UsecaseError {
  return "rejectedWinners" in judgement
    ? new UsecaseError(judgement.reason, { rejectedWinners: judgement.rejectedWinners })
    : new UsecaseError(judgement.reason);
}
