import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";

import { claimSeedsOf } from "../../domain/claims/claim";
import { createIdempotencyResult } from "../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import { planAccountChanges } from "../../domain/points/point-account-plan";
import { D1ClaimRepository } from "../../infrastructure/db/repositories/d1-claim-repository";
import { nextPositionAt } from "./corrections";

/**
 * 受領の契機を直接動かすテストが使う、Accountsの一覧を介さない受領本体の確定。
 * 受領のAPIと同じ保存先で、受取先キーを直接指定して受領本体のbatchを確定する。
 * @see ../../usecases/corrections/advance-receipt-trigger.worker.test.ts
 * @see ../../http/routes/claim-routes.worker.test.ts
 */

/**
 * 受領本体の確定で作った受領の契機と、受領した対象の初回行。
 */
export interface TestReceipt {
  triggerId: string;
  idempotencyResultId: string;
  receiptLedgerEntryId: string;
  claimedIds: string[];
  receivedAt: number;
}

/**
 * 本人`userId`が、受取先キー`recipientKeys`の未受領の対象を受領した状態を、受領のAPIと同じ1回のbatchで確定する。
 * 対象は`(対象月, 初回登録日時, 初回行ID)`の順とし、最初の対象を代表行にする。
 * 採用の判定はせず、一致した未受領の対象を全部受領する。
 * 受領日時は、どの元取引・契機よりも位置が後の時刻とする。
 */
export async function claimForTest({
  userId,
  recipientKeys,
}: {
  userId: string;
  recipientKeys: string[];
}): Promise<TestReceipt> {
  const claims = new D1ClaimRepository(drizzle(env.DB));
  const { targets, accounts } = await claims.findClaimSnapshot(userId, {
    recipientKeys,
    profileUrls: [],
  });
  if (targets.length === 0) throw new Error("No unclaimed targets.");
  const plan = planAccountChanges(
    accounts,
    targets.map((target) => ({
      userId,
      evaluationCriterionId: target.evaluationCriterionId,
      deltaAmount: target.currentAmount,
      affectsEvaluationTotal: target.affectsEvaluationTotal,
      requiresSufficientBalance: false,
    })),
  );
  if (!plan.ok) throw new Error(plan.reason);
  const receivedAt = await nextPositionAt();
  const receiptLedgerEntryId = targets[0]!.id;
  const result = createIdempotencyResult({
    scope: { owner: { userId }, operation: "CLAIM_COMMIT", idempotencyKey: crypto.randomUUID() },
    requestHash: "0".repeat(64),
    status: 201,
    resultId: receiptLedgerEntryId,
    data: { completion: "INCOMPLETE" },
    committedAt: receivedAt,
    followUpPending: true,
    inputPending: false,
  });
  const triggerId = createPrefixedId("ctrg");
  const outcome = await claims.commitClaim({
    userId,
    receivedAt,
    receipt: {
      accountsOrigin: "https://accounts.example.com",
      accountsUserId: userId,
      requestId: "req_test",
    },
    targets,
    accountWrites: plan.writes,
    triggerId,
    seeds: claimSeedsOf(targets),
    result,
  });
  if (outcome !== "COMMITTED") throw new Error("The test receipt was not committed.");
  return {
    triggerId,
    idempotencyResultId: result.id,
    receiptLedgerEntryId,
    claimedIds: targets.map(({ id }) => id),
    receivedAt,
  };
}
