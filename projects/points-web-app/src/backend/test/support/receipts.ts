import BigNumber from "bignumber.js";
import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";

import type { ClosureAxis } from "../../domain/distribution/correction-closure";
import { createIdempotencyResult } from "../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import { planAccountChanges } from "../../domain/points/point-account-plan";
import { saveIdempotencyResultQueries } from "../../infrastructure/db/repositories/d1-idempotency-result-repository";
import {
  findPointAccountStates,
  pointLedgerCommitQueries,
} from "../../infrastructure/db/repositories/d1-point-ledger-queries";
import { nextPositionAt } from "./corrections";

/**
 * 受領の契機を直接動かすテストが使う、受領本体の確定の代わり。
 * 受領のAPI（段階6bの次の手順）ができるまで、受領本体のbatchと同じ行をD1へ直接書く。
 * @see ../../usecases/corrections/advance-receipt-trigger.worker.test.ts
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
 * 本人`userId`が、受取先キー`recipientKeys`の未受領の対象を受領した状態を、受領本体の確定と同じ1回のbatchで書く。
 * 対象は`(対象月, 初回登録日時, 初回行ID)`の順とし、最初の対象を代表行にする。
 * 書くもの：対象の初回行の受領の列（受領日時・代表行・末尾の行・`version`）、対象の全行の`user_id`、本人の口座、受領の契機（種は、累計評価額へ反映する対象の軸ごとの最初の元取引の位置）、冪等性の結果。
 * 受領日時は、どの元取引・契機よりも位置が後の時刻とする。
 */
export async function claimForTest({
  userId,
  recipientKeys,
}: {
  userId: string;
  recipientKeys: string[];
}): Promise<TestReceipt> {
  const db = drizzle(env.DB);
  const receivedAt = await nextPositionAt();
  const keys = JSON.stringify(recipientKeys);
  const { results: targets } = await env.DB.prepare(
    `SELECT target.id, target.evaluation_criterion_id, target.affects_evaluation_total,
      origin.created_at AS origin_at, origin.id AS origin_id,
      (SELECT json_group_array(row.delta_amount) FROM point_ledger_entry AS row WHERE row.target_ledger_entry_id = target.id) AS amounts,
      (SELECT row.id FROM point_ledger_entry AS row WHERE row.target_ledger_entry_id = target.id
        AND NOT EXISTS (SELECT 1 FROM point_ledger_entry AS next WHERE next.previous_ledger_entry_id = row.id)) AS last_id
    FROM point_ledger_entry AS target
    JOIN point_ledger_entry AS origin ON origin.id = target.origin_ledger_entry_id
    WHERE target.received_at IS NULL AND target.id = target.target_ledger_entry_id
      AND target.recipient_key IN (SELECT value FROM json_each(?))
    ORDER BY target.evaluation_month, target.created_at, target.id`,
  )
    .bind(keys)
    .all<{
      id: string;
      evaluation_criterion_id: string;
      affects_evaluation_total: number;
      origin_at: number;
      origin_id: string;
      amounts: string;
      last_id: string;
    }>();
  if (targets.length === 0) throw new Error("No unclaimed targets.");
  const receiptLedgerEntryId = targets[0]!.id;
  const reflections = targets.map((target) => ({
    userId,
    evaluationCriterionId: target.evaluation_criterion_id,
    deltaAmount: (JSON.parse(target.amounts) as string[]).reduce(
      (sum, amount) => sum.plus(amount),
      new BigNumber(0),
    ),
    affectsEvaluationTotal: target.affects_evaluation_total === 1,
    requiresSufficientBalance: false,
  }));
  const plan = planAccountChanges(await findPointAccountStates(db, reflections), reflections);
  if (!plan.ok) throw new Error(plan.reason);
  const seeds = new Map<string, ClosureAxis>();
  for (const target of targets) {
    if (target.affects_evaluation_total !== 1) continue;
    const seed = seeds.get(target.evaluation_criterion_id);
    const from = { at: target.origin_at, id: target.origin_id };
    if (
      seed === undefined ||
      from.at < seed.from.at ||
      (from.at === seed.from.at && from.id < seed.from.id)
    ) {
      seeds.set(target.evaluation_criterion_id, {
        evaluationCriterionId: target.evaluation_criterion_id,
        from,
      });
    }
  }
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
  const claimed = JSON.stringify(targets.map(({ id, last_id }) => [id, last_id]));
  const [first, ...rest] = [
    ...saveIdempotencyResultQueries(db, result),
    ...pointLedgerCommitQueries(db, { now: receivedAt, entries: [], accountWrites: plan.writes }),
  ];
  await db.batch([first!, ...rest]);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE point_ledger_entry SET received_at = ?1, receipt_representative_ledger_entry_id = ?2,
        receipt_last_ledger_entry_id = (SELECT value ->> 1 FROM json_each(?3) WHERE value ->> 0 = point_ledger_entry.id),
        version = version + 1
      WHERE id IN (SELECT value ->> 0 FROM json_each(?3))`,
    ).bind(receivedAt, receiptLedgerEntryId, claimed),
    env.DB.prepare(
      `UPDATE point_ledger_entry SET user_id = ?1
      WHERE target_ledger_entry_id IN (SELECT value ->> 0 FROM json_each(?2))`,
    ).bind(userId, claimed),
    env.DB.prepare(
      `INSERT INTO correction_trigger (id, kind, idempotency_result_id, receipt_ledger_entry_id, seeds, reference_at, created_at)
      VALUES (?, 'RECEIPT', ?, ?, ?, ?, ?)`,
    ).bind(
      triggerId,
      result.id,
      receiptLedgerEntryId,
      JSON.stringify([...seeds.values()]),
      receivedAt,
      receivedAt,
    ),
  ]);
  return {
    triggerId,
    idempotencyResultId: result.id,
    receiptLedgerEntryId,
    claimedIds: targets.map(({ id }) => id),
    receivedAt,
  };
}
