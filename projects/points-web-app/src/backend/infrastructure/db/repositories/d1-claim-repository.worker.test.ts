import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vite-plus/test";

import { claimSeedsOf } from "../../../domain/claims/claim";
import { recipientKeyOf } from "../../../domain/distribution/recipient-key";
import { createIdempotencyResult } from "../../../domain/idempotency/idempotency-result";
import { createPrefixedId } from "../../../domain/ids/prefixed-id";
import type { ClaimCommitOutcome } from "../../../usecases/ports/claim-repository";
import { nextPositionAt, registerEvaluation } from "../../../test/support/corrections";
import { insertEvaluationCriterion } from "../../../test/support/evaluation-criteria";
import { M2 } from "../../../test/support/monthly-evaluation-settings";
import { insertCorrectionTrigger, insertLedgerEntry } from "../../../test/support/point-ledger";
import { insertUser } from "../../../test/support/user-rows";
import { D1ClaimRepository } from "./d1-claim-repository";

const repository = new D1ClaimRepository(drizzle(env.DB));

/**
 * 読んだ後に前提が崩れた受領本体を確定せず、何も変えないことを確かめる。
 * 位置・対象・口座の検査は同時の受領・訂正・元取引の確定で起きるため、読み出しと確定の間の変化をD1へ直接入れて作る。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#受領の処理順と確定
 */
describe("受領本体の確定の検査", () => {
  it("受領の時刻と同じか後の位置の元取引があれば確定しない", async () => {
    const { userId, targetId, commit } = await setUp();
    const createdAt = await createdAtOf(targetId);

    expect(await commit(createdAt)).toBe("CONFLICT");
    expect(await commit(createdAt - 1)).toBe("CONFLICT");
    expect(await receivedAtOf(targetId)).toBeNull();
    expect(await accountRowsOf(userId)).toBe(0);
    expect(await commit(await nextPositionAt())).toBe("COMMITTED");
  });

  it("読んだ後に対象が更新されるか、対象へ行が足されていれば確定しない", async () => {
    const versionChanged = await setUp();
    await env.DB.prepare("UPDATE point_ledger_entry SET version = version + 1 WHERE id = ?")
      .bind(versionChanged.targetId)
      .run();
    expect(await versionChanged.commit(await nextPositionAt())).toBe("CONFLICT");

    const rowAppended = await setUp();
    const correctionTriggerId = await insertCorrectionTrigger({
      evaluationCriterionId: rowAppended.criterionId,
      referenceAt: 1,
    });
    await insertLedgerEntry({
      evaluationCriterionId: rowAppended.criterionId,
      evaluationMonth: M2,
      deltaAmount: "-1",
      isCorrection: true,
      correctionTriggerId,
      originLedgerEntryId: rowAppended.targetId,
      targetLedgerEntryId: rowAppended.targetId,
      previousLedgerEntryId: rowAppended.targetId,
      recipientKey: rowAppended.recipientKey,
      recipientType: "PROVIDER_ACCOUNT",
      recipientProvider: "github",
      recipientProviderAccountId: rowAppended.providerAccountId,
      createdAt: 1,
    });
    expect(await rowAppended.commit(await nextPositionAt())).toBe("CONFLICT");
    expect(await receivedAtOf(rowAppended.targetId)).toBeNull();
  });
});

// --------------------------------------------------

/**
 * 本人の決まっていない宛先への評価を登録して受領の対象を読み、読んだ内容で確定する関数を返す。
 */
async function setUp() {
  const userId = await insertUser();
  const criterionId = await insertEvaluationCriterion({ updatedByUserId: userId });
  const providerAccountId = crypto.randomUUID();
  const recipientKey = recipientKeyOf({
    type: "PROVIDER_ACCOUNT",
    provider: "github",
    providerAccountId,
  });
  const { id: targetId } = await registerEvaluation({
    criterionId,
    evaluationMonth: M2,
    userId,
    recipientKey,
    amount: "10",
  });
  const { targets } = await repository.findClaimSnapshot(userId, {
    recipientKeys: [recipientKey],
    profileUrls: [],
  });
  const commit = (receivedAt: number): Promise<ClaimCommitOutcome> =>
    repository.commitClaim({
      userId,
      receivedAt,
      receipt: {
        accountsOrigin: "https://accounts.example.com",
        accountsUserId: "u",
        requestId: "r",
      },
      targets,
      accountWrites: [
        {
          userId,
          evaluationCriterionId: criterionId,
          expectedVersion: null,
          balance: targets[0]!.currentAmount,
          evaluationTotal: targets[0]!.currentAmount,
        },
      ],
      triggerId: createPrefixedId("ctrg"),
      seeds: claimSeedsOf(targets),
      result: createIdempotencyResult({
        scope: {
          owner: { userId },
          operation: "CLAIM_COMMIT",
          idempotencyKey: crypto.randomUUID(),
        },
        requestHash: "0".repeat(64),
        status: 201,
        resultId: targetId,
        data: { completion: "INCOMPLETE" },
        committedAt: receivedAt,
        followUpPending: true,
        inputPending: false,
      }),
    });
  return { userId, criterionId, recipientKey, providerAccountId, targetId, commit };
}

function createdAtOf(id: string): Promise<number> {
  return env.DB.prepare("SELECT created_at FROM point_ledger_entry WHERE id = ?")
    .bind(id)
    .first<number>("created_at")
    .then((value) => value!);
}

function receivedAtOf(id: string) {
  return env.DB.prepare("SELECT received_at FROM point_ledger_entry WHERE id = ?")
    .bind(id)
    .first<number | null>("received_at");
}

function accountRowsOf(userId: string) {
  return env.DB.prepare("SELECT count(*) AS count FROM point_account WHERE user_id = ?")
    .bind(userId)
    .first<number>("count");
}
