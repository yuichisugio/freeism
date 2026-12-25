import BigNumber from "bignumber.js";
import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import type { DirectEvaluationResultData } from "../../../domain/direct-evaluations/direct-evaluation";
import { createIdempotencyResult } from "../../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../../domain/ids/prefixed-id";
import type { NewLedgerEntry } from "../../../domain/points/point-ledger-entry";
import { insertEvaluationCriterion } from "../../../test/support/evaluation-criteria";
import { insertCorrectionTrigger, insertLedgerEntry } from "../../../test/support/point-ledger";
import { insertUser } from "../../../test/support/user-rows";
import { D1DirectEvaluationRepository } from "./d1-direct-evaluation-repository";

const DAY_MS = 86_400_000;

/**
 * テストごとに、前のテストで入れた行より後になる確定の時刻。
 */
let now = Date.UTC(2030, 0, 1);

let actorId: string;
let criterionId: string;

beforeEach(async () => {
  now += DAY_MS;
  actorId = await insertUser();
  criterionId = await insertEvaluationCriterion({ updatedByUserId: actorId });
});

/**
 * 直接評価の確定で、元取引の位置と確定の順が逆転しないことを確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#宛先と配分の重み
 */
describe("直接評価の確定の位置の検査", () => {
  it("位置が後の元取引の初回行があれば、何も確定せずに位置の逆転を返す", async () => {
    await insertLedgerEntry({ evaluationCriterionId: criterionId, createdAt: now + 1 });
    const entry = directEvaluation();

    expect(await commitAt(now, entry)).toBe("POSITION_INVERTED");

    expect(await ledgerRowOf(entry.id)).toBeNull();
    expect(await resultCountOf(actorId)).toBe(0);
  });

  it("位置が後の訂正の契機があれば、何も確定せずに位置の逆転を返す", async () => {
    await insertCorrectionTrigger({ evaluationCriterionId: criterionId, referenceAt: now + 1 });
    const entry = directEvaluation();

    expect(await commitAt(now, entry)).toBe("POSITION_INVERTED");

    expect(await ledgerRowOf(entry.id)).toBeNull();
  });

  it("位置が前の元取引・契機と、元取引でない後の行は妨げず、確定の時刻で確定する", async () => {
    await insertLedgerEntry({ evaluationCriterionId: criterionId, createdAt: now - 1 });
    await insertCorrectionTrigger({ evaluationCriterionId: criterionId, referenceAt: now - 1 });
    const origin = await insertLedgerEntry({
      evaluationCriterionId: criterionId,
      createdAt: now - 1,
    });
    await insertLedgerEntry({
      evaluationCriterionId: criterionId,
      entryType: "DISTRIBUTION_CREDIT",
      createdAt: now + 1,
      originLedgerEntryId: origin,
      parentLedgerEntryId: origin,
    });
    const entry = directEvaluation();

    expect(await commitAt(now, entry)).toBe("COMMITTED");

    expect(await ledgerRowOf(entry.id)).toEqual({ created_at: now });
  });
});

// --------------------------------------------------

/**
 * 本人へ受領済みの、分配を始めない直接評価の初回行を作る。
 */
function directEvaluation(): NewLedgerEntry {
  const id = createPrefixedId("ledger");
  return {
    id,
    entryType: "DIRECT_EVALUATION",
    evaluationCriterionId: criterionId,
    deltaAmount: new BigNumber(0),
    affectsEvaluationTotal: true,
    evaluationMonth: "2030-01",
    originLedgerEntryId: id,
    targetLedgerEntryId: id,
    recipientKey: `USER:${actorId}`,
    userId: actorId,
    receivedAt: now,
  };
}

/**
 * 1件の最初の確定の単位を、指定した時刻で確定する。
 */
function commitAt(committedAt: number, entry: NewLedgerEntry) {
  const result = createIdempotencyResult<DirectEvaluationResultData>({
    scope: {
      owner: { userId: actorId },
      operation: "DIRECT_EVALUATION_COMMIT",
      idempotencyKey: crypto.randomUUID(),
    },
    requestHash: "0".repeat(64),
    status: 201,
    resultId: entry.id,
    data: { evaluationCriterionId: criterionId, entries: [], completion: "COMPLETED" },
    committedAt,
    followUpPending: false,
    inputPending: false,
  });
  return new D1DirectEvaluationRepository(drizzle(env.DB)).commitUnit({
    committedAt,
    entries: [entry],
    accountWrites: [],
    originLedgerEntryIds: [],
    undistributedRecipientUserIds: [],
    result,
    start: true,
  });
}

/**
 * 履歴の行の確定日時をD1から読む。
 */
function ledgerRowOf(id: string) {
  return env.DB.prepare("SELECT created_at FROM point_ledger_entry WHERE id = ?").bind(id).first();
}

/**
 * 本人の冪等性の結果の数をD1から数える。
 */
async function resultCountOf(userId: string): Promise<number> {
  const row = await env.DB.prepare("SELECT count(*) AS n FROM idempotency_result WHERE user_id = ?")
    .bind(userId)
    .first<{ n: number }>();
  return row!.n;
}
