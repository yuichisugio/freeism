import BigNumber from "bignumber.js";

import { type ClaimRecipients, claimSeedsOf } from "../../domain/claims/claim";
import { compareTexts } from "../../domain/distribution/recipient-key";
import {
  createIdempotencyResult,
  type IdempotencyCompletion,
  type IdempotencyResult,
} from "../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import { formatAmount } from "../../domain/money/amount";
import { planAccountChanges } from "../../domain/points/point-account-plan";
import {
  executeIdempotently,
  type IdempotencyDependencies,
  type IdempotentRequest,
} from "../idempotency/execute-idempotently";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import type { AuditTarget } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  type ClaimPlanningDependencies,
  fetchClaimSource,
  planClaim,
  recipientsOfSource,
} from "./plan-claim";

/**
 * 受領の確定が使う依存。
 */
export interface ClaimCommitDependencies extends ClaimPlanningDependencies {
  idempotency: IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * 再送に返す確定の結果の本文。
 * 受領本体で受領した件数と評価軸ごとの集計を持ち、本人の増減は応答のたびに確定した記録から求める。
 * 続きの完了では`completion`だけを書き換える。
 */
interface ClaimResultData {
  completion: IdempotencyCompletion;
  claimedCount: number;
  byEvaluationCriterion: Omit<
    ClaimCommitResponse["byEvaluationCriterion"][number],
    "distributionDeltaAmount"
  >[];
}

/**
 * 確定の応答。
 * 同じキーの再送にも、そのキーで受領した件数・評価軸別の受領と、受領の契機がこれまでに本人へ書いた増減の合計を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1meclaims
 */
export interface ClaimCommitResponse {
  claimedCount: number;
  byEvaluationCriterion: {
    evaluationCriterionId: string;
    claimAmount: string;
    positiveCount: number;
    negativeCount: number;
    totalCount: number;
    distributionDeltaAmount: string;
  }[];
  completion: IdempotencyCompletion;
}

/**
 * 受領本体の確定の試行の回数。
 * 読んだ後の位置・対象・口座の競合では、読み直して確定し直す。
 */
const CLAIM_COMMIT_ATTEMPTS = 3;

/**
 * 続きを進めた後に、本人へ書いた増減を読む呼び出し回数。
 */
const DELTA_READ_D1_CALLS = 1;

/**
 * 指定した連携で照合できる未受領の対象を受領し、受領に続く再分配・訂正を予算の範囲で進める。
 * 新しい要求では、連携と接続先を確かめてAccountsから最新の一覧を取得し、受領と別の呼び出しで連携の行へ保存してから計画する。
 * 一覧の取得に失敗したら、一覧も受領も保存しない。
 * 手動受領（`validationHash`あり）では確認内容を照らし、変わっていれば`CONFIRMATION_CHANGED`とする。
 * 受領できる対象がなければ、確認した対象が受領済みになった再送も含めて、0件の正常完了とする。
 * 受領本体は、件数によらず1回のbatchと1件の受領の契機で確定し、位置・対象・口座の競合が続けば`CONFIRMATION_CHANGED`とする。
 * 同じキーの再送では、一覧を取得し直さず、連携も確かめ直さずに、保存した結果の続きだけを進める。
 * 応答と再送の応答には、そのキーで受領した件数・評価軸別の受領と、受領の契機がこれまでに本人へ書いた増減の合計を返す。
 * 監査には、この要求で受領した件数を記録する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1meclaims
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#受領の処理順と確定
 * @see ../../http/routes/claim-routes.worker.test.ts
 */
export async function commitClaim(
  deps: ClaimCommitDependencies,
  {
    userId,
    accountsLinkId,
    validationHash,
    request,
    audit,
  }: {
    userId: string;
    accountsLinkId: string;
    validationHash: string | null;
    request: IdempotentRequest;
    audit: AuditContext & { requestId: string };
  },
): Promise<{ status: number; data: ClaimCommitResponse }> {
  const target: AuditTarget = { ...audit, operation: "confirmMyClaim", resourceType: "CLAIM" };
  const { followUps } = deps.idempotency;
  // 続きの後に本人への増減を読む分を、続きの予算から除く。
  const idempotency: IdempotencyDependencies = {
    ...deps.idempotency,
    followUps: {
      ...followUps,
      budget: { remainingCalls: () => followUps.budget.remainingCalls() - DELTA_READ_D1_CALLS },
    },
  };
  const result = await executeIdempotently<ClaimResultData>(idempotency, request, {
    execute: async () => {
      try {
        const source = await fetchClaimSource(deps, { userId, accountsLinkId });
        const saved = await deps.links.saveExternalAccounts({
          linkId: source.link.id,
          userId,
          externalAccounts: source.externalAccounts,
          fetchedAt: deps.clock(),
        });
        if (!saved) throw new UsecaseError("ACCOUNTS_LINK_NOT_FOUND");
        const committed = await claimTargets(deps, {
          userId,
          recipients: recipientsOfSource(source),
          receipt: {
            accountsOrigin: source.accountsOrigin,
            accountsUserId: source.link.accountsUserId,
            requestId: audit.requestId,
          },
          validationHash,
          request,
        });
        deps.logWriter.audit({
          ...target,
          outcome: "SUCCESS",
          code: "OK",
          claimedCount: committed.data.claimedCount,
        });
        return committed;
      } catch (error) {
        if (error instanceof UsecaseError) {
          deps.logWriter.audit({ ...target, outcome: "REJECTED", code: error.code });
        }
        throw error;
      }
    },
  });

  const deltas =
    result.resultId === null
      ? new Map<string, BigNumber>()
      : await deps.claims.sumTriggerDeltas({ idempotencyResultId: result.id, userId });
  return {
    status: result.status,
    data: {
      claimedCount: result.data.claimedCount,
      byEvaluationCriterion: responseSummariesOf(result.data.byEvaluationCriterion, deltas),
      completion: result.data.completion,
    },
  };
}

// --------------------------------------------------

/**
 * 計画した対象を受領本体として確定し、受領した件数と評価軸ごとの集計を持つ冪等性の結果を返す。
 * 確定の時刻は、読んだ最も後の位置より後で、batchを作る直前に取る。
 * 競合したら読み直し、手動受領では読み直した内容でも確認内容を照らす。
 */
async function claimTargets(
  deps: ClaimCommitDependencies,
  {
    userId,
    recipients,
    receipt,
    validationHash,
    request,
  }: {
    userId: string;
    recipients: ClaimRecipients;
    receipt: { accountsOrigin: string; accountsUserId: string; requestId: string };
    validationHash: string | null;
    request: IdempotentRequest;
  },
): Promise<IdempotencyResult<ClaimResultData>> {
  for (let attempt = 0; attempt < CLAIM_COMMIT_ATTEMPTS; attempt += 1) {
    const planned = await planClaim(deps, { userId, recipients });
    if (planned.targets.length === 0) {
      const result = createIdempotencyResult<ClaimResultData>({
        scope: request.scope,
        requestHash: request.requestHash,
        status: 201,
        resultId: null,
        data: { completion: "COMPLETED", claimedCount: 0, byEvaluationCriterion: [] },
        committedAt: deps.clock(),
        followUpPending: false,
        inputPending: false,
      });
      await deps.claims.saveResult(result);
      return result;
    }
    if (validationHash !== null && planned.validationHash !== validationHash) {
      throw new UsecaseError("CONFIRMATION_CHANGED");
    }
    const accountPlan = planAccountChanges(
      planned.accounts,
      planned.targets.map((target) => ({
        userId,
        evaluationCriterionId: target.evaluationCriterionId,
        deltaAmount: target.currentAmount,
        affectsEvaluationTotal: target.affectsEvaluationTotal,
        requiresSufficientBalance: false,
      })),
    );
    if (!accountPlan.ok) throw new Error(`The claim cannot be reflected: ${accountPlan.reason}`);
    const receivedAt = Math.max(deps.clock(), planned.latestPositionAt + 1);
    const result = createIdempotencyResult<ClaimResultData>({
      scope: request.scope,
      requestHash: request.requestHash,
      status: 201,
      resultId: planned.targets[0]!.id,
      data: {
        completion: "INCOMPLETE",
        claimedCount: planned.targets.length,
        byEvaluationCriterion: planned.summaries.map(({ claimAmount, ...summary }) => ({
          ...summary,
          claimAmount: formatAmount(claimAmount),
        })),
      },
      committedAt: receivedAt,
      followUpPending: true,
      inputPending: false,
    });
    const outcome = await deps.claims.commitClaim({
      userId,
      receivedAt,
      receipt,
      targets: planned.targets,
      accountWrites: accountPlan.writes,
      triggerId: createPrefixedId("ctrg"),
      seeds: claimSeedsOf(planned.targets),
      result,
    });
    if (outcome === "COMMITTED") return result;
  }
  throw new UsecaseError("CONFIRMATION_CHANGED");
}

/**
 * 受領した評価軸の集計と、受領の契機が本人へ書いた増減を、応答の評価軸別の結果にする。
 * 受領した評価軸を集計の順に並べ、増減だけがある評価軸は評価軸IDの順に後ろへ加える。
 */
function responseSummariesOf(
  summaries: ClaimResultData["byEvaluationCriterion"],
  deltas: ReadonlyMap<string, BigNumber>,
): ClaimCommitResponse["byEvaluationCriterion"] {
  const claimedIds = new Set(summaries.map(({ evaluationCriterionId }) => evaluationCriterionId));
  const deltaOnly = [...deltas.keys()]
    .filter((id) => !claimedIds.has(id))
    .toSorted(compareTexts)
    .map((evaluationCriterionId) => ({
      evaluationCriterionId,
      claimAmount: "0",
      positiveCount: 0,
      negativeCount: 0,
      totalCount: 0,
    }));
  return [...summaries, ...deltaOnly].map((summary) => ({
    ...summary,
    distributionDeltaAmount: formatAmount(
      deltas.get(summary.evaluationCriterionId) ?? new BigNumber(0),
    ),
  }));
}
