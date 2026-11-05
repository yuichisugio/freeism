import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { recipientKeyOf } from "../../domain/distribution/recipient-key";
import { formatTicks, toTicks } from "../../domain/money/amount-ticks";
import type { RecipientInput } from "../../domain/recipients/recipient-input";
import {
  type SubstitutionContribution,
  substitutionRootsOf,
} from "../../domain/substitution/substitution-roots";
import { CountingD1Database, d1CallBudgetOf } from "../../infrastructure/db/counting-d1-database";
import { D1CorrectionTriggerRepository } from "../../infrastructure/db/repositories/d1-correction-trigger-repository";
import { D1DistributionRepository } from "../../infrastructure/db/repositories/d1-distribution-repository";
import { D1PointPackageRepository } from "../../infrastructure/db/repositories/d1-point-package-repository";
import { insertAutoDistributionSetting } from "../../test/support/auto-distribution";
import { insertEvaluationCriterion } from "../../test/support/evaluation-criteria";
import {
  closeOpenCorrectionTriggers,
  type CommitData,
  finishPendingFollowUps,
  insertOpenTrigger,
  insertPendingEvaluation,
  insertPendingFollowUp,
  insertReceivedEvaluation,
  insertSetting,
  insertSourceCredit,
  M2,
  PENDING_KEY,
  previewAndCommit,
  setUpTargetAndSource,
  storedResultOf,
  substitutionItem,
  versionsOf,
} from "../../test/support/monthly-evaluation-settings";
import { insertLedgerEntry, insertPointAccount } from "../../test/support/point-ledger";
import { insertPointPackage } from "../../test/support/point-packages";
import { insertUser } from "../../test/support/user-rows";
import worker from "../../test/support/worker-entry";
import { advanceDistribution } from "../distribution/advance-distribution";
import { advanceCorrectionTrigger } from "./advance-correction-trigger";

const DAY_MS = 86_400_000;

beforeEach(async () => {
  // 日次Cronは全体の契機と続きを進めるため、前のテストの契機と続きを残さない。
  await closeOpenCorrectionTriggers();
  await env.DB.prepare("DELETE FROM ledger_follow_up").run();
});

/**
 * 月別設定の確定（`PATCH`）が作る訂正の契機の、段階2（新しい代用評価の組の作成）と、組の初回の分配を確かめる。
 * 評価軸・元評価・本人設定はD1へ直接入れ、確定は試算の検証値で送る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
describe("訂正の契機の段階2（代用評価の組）", () => {
  it("未設定の月を代用評価にすると、元評価ごとに組を作り、正の本人の根を同じ要求で自動分配して201・COMPLETEDを返す", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const [personA, personC] = [await insertUser(), await insertUser()];
    const keyOfA = `USER:${personA}`;
    const first = await insertReceivedEvaluation(sourceId, M2, personA, "100", Date.now() - 2_000);
    await insertSourceCredit({
      criterionId: sourceId,
      evaluationMonth: M2,
      originLedgerEntryId: first,
      recipientKey: PENDING_KEY,
      amount: "30",
    });
    const second = await insertPendingEvaluation(sourceId, M2, "20");
    // Aさんは、受け取った付与先のポイントの半分を、付与先の累計評価額を持つCさんへ配る。
    await insertPointAccount({
      userId: personC,
      evaluationCriterionId: targetId,
      balance: "10",
      evaluationTotal: "10",
    });
    await registerSetting(userId, personA, [targetId]);

    const {
      response,
      idempotencyKey,
      preview: confirmed,
    } = await previewAndCommit(browser, targetId, [substitutionItem(sourceId)]);

    expect(response.status).toBe(201);
    expect((await response.json<{ data: CommitData }>()).data).toMatchObject({
      completion: "COMPLETED",
      lastCompletedMonth: M2,
    });
    const [version] = await versionsOf(targetId);
    expect(version).toMatchObject({
      trigger_corrections_completed_at: expect.any(Number),
      trigger_completed_at: expect.any(Number),
    });
    const roots = await storedRootsOf(targetId, M2);
    // 根は、元評価ごとに受取先の額へ係数を掛けて最小単位へ切り捨てた、純粋な関数の結果と一致する。
    const expectedRoots = (
      [
        [
          first,
          [
            { recipientKey: keyOfA, ticks: toTicks("100") },
            { recipientKey: PENDING_KEY, ticks: toTicks("30") },
          ],
        ],
        [second, [{ recipientKey: PENDING_KEY, ticks: toTicks("20") }]],
      ] as [string, SubstitutionContribution[]][]
    ).flatMap(([source, contributions]) =>
      substitutionRootsOf(contributions, toTicks("0.5"), toTicks("1")).map(
        ({ recipientKey, ticks }) => ({
          substitution_source_ledger_entry_id: source,
          recipient_key: recipientKey,
          delta_amount: formatTicks(ticks),
        }),
      ),
    );
    expect(expectedRoots.map(({ delta_amount }) => delta_amount)).toEqual(["50", "15", "10"]);
    expect(roots).toEqual(expectedRoots.map((root) => expect.objectContaining(root)));
    const [rootA, pendingOfFirst, pendingOfSecond] = roots as [StoredRoot, StoredRoot, StoredRoot];
    expect(rootA).toMatchObject({
      origin_ledger_entry_id: rootA.id,
      target_ledger_entry_id: rootA.id,
      is_correction: 0,
      affects_evaluation_total: 1,
      monthly_evaluation_setting_version_id: version!.id,
      correction_trigger_id: null,
      evaluation_at: null,
      actor_user_id: null,
      request_id: null,
      user_id: personA,
      received_at: rootA.created_at,
      recipient_type: null,
    });
    // 組の全部の根は、組の最初の根を元取引にする。
    expect(pendingOfFirst).toMatchObject({
      origin_ledger_entry_id: rootA.id,
      target_ledger_entry_id: pendingOfFirst.id,
      user_id: null,
      received_at: null,
      recipient_type: "URL",
    });
    expect(pendingOfSecond.origin_ledger_entry_id).toBe(pendingOfSecond.id);
    // 試算の増減と、確定した根の受取先ごとの合計が一致する。
    expect(totalsByRecipientOf(roots)).toEqual(
      Object.fromEntries(
        confirmed.changes.map((change) => {
          const recipientUserId = change.recipientUserId as string | null;
          return [
            recipientUserId === null
              ? recipientKeyOf(change.recipient as RecipientInput)
              : `USER:${recipientUserId}`,
            change.newAmount,
          ];
        }),
      ),
    );
    // 正の本人の根だけを自動分配し、本人が決まっていない根は受領まで配らない。
    expect(await creditsOf(rootA.id)).toEqual([`${keyOfA}>USER:${personC}=25`]);
    expect(await creditsOf(pendingOfSecond.id)).toEqual([]);
    expect(await accountOf(personA, targetId)).toEqual({ balance: "25", evaluation_total: "50" });
    expect(await accountOf(personC, targetId)).toEqual({ balance: "35", evaluation_total: "35" });
    expect(await originAxesOf(rootA.id)).toEqual([
      { evaluation_criterion_id: sourceId, kind: "SUBSTITUTION_SOURCE" },
      { evaluation_criterion_id: targetId, kind: "WEIGHT" },
    ]);
    expect(await originAxesOf(pendingOfSecond.id)).toEqual([
      { evaluation_criterion_id: sourceId, kind: "SUBSTITUTION_SOURCE" },
    ]);
    const stored = (await storedResultOf(userId, idempotencyKey))!;
    expect(stored).toMatchObject({
      follow_up_pending: 0,
      input_pending: 0,
      expires_at: expect.any(Number),
    });
    expect(await followUpCountOf(stored.id)).toBe(0);
  });

  it("組の後の根の分配は、前の根の木全体を重みに含め、自分の根の額だけを除く", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const otherId = await insertEvaluationCriterion({ updatedByUserId: userId });
    // 受取先キーの順に、Pさんの根、Qさんの根とする。
    const [personP, personQ] = [await insertUser(), await insertUser()].toSorted();
    const [personC, personD] = [await insertUser(), await insertUser()];
    const [p, q, c, d] = [personP, personQ, personC, personD].map((id) => `USER:${id}`);
    const evaluation = await insertReceivedEvaluation(sourceId, M2, personP!, "100");
    await insertSourceCredit({
      criterionId: sourceId,
      evaluationMonth: M2,
      originLedgerEntryId: evaluation,
      recipientKey: q!,
      amount: "32",
    });
    // Pさんは別の軸の重み（Dさん10）で、Qさんは付与先の軸の重み（Cさん10）で、受け取った額の半分を配る。
    await insertPointAccount({
      userId: personC,
      evaluationCriterionId: targetId,
      balance: "10",
      evaluationTotal: "10",
    });
    await insertPointAccount({
      userId: personD,
      evaluationCriterionId: otherId,
      balance: "10",
      evaluationTotal: "10",
    });
    await registerSetting(userId, personP!, [otherId]);
    await registerSetting(userId, personQ!, [targetId]);

    const { response } = await previewAndCommit(browser, targetId, [
      substitutionItem(sourceId, M2, "1"),
    ]);

    expect(response.status).toBe(201);
    const roots = await storedRootsOf(targetId, M2);
    expect(
      roots.map(({ recipient_key, delta_amount }) => `${recipient_key}=${delta_amount}`),
    ).toEqual([`${p}=100`, `${q}=32`]);
    // Pさんの木は、Dさんへ50を配る。
    // Qさんの16は、付与先の軸の重み（Cさん10）に前の根の木（Pさん100・Dさん50）を足した重みで、10・5・1に分ける。
    // Qさんの木で受け取ったPさんは、別の軸の重みで5をDさんへ配る。
    expect(await creditsOf(roots[0]!.id)).toEqual(
      [`${p}>${d}=50`, `${q}>${p}=10`, `${q}>${d}=5`, `${q}>${c}=1`, `${p}>${d}=5`].toSorted(),
    );
    expect(await accountOf(personP!, targetId)).toEqual({ balance: "55", evaluation_total: "110" });
    expect(await accountOf(personD, targetId)).toEqual({ balance: "60", evaluation_total: "60" });
  });

  it("設定を変えない代用評価の再計算は、前回の後に増えた元評価の組だけを作り、既存の組を変えない", async () => {
    const { browser, targetId, sourceId } = await setUpTargetAndSource();
    const [personA, personB] = [await insertUser(), await insertUser()];
    await insertReceivedEvaluation(sourceId, M2, personA, "10");
    await previewAndCommit(browser, targetId, [substitutionItem(sourceId)]);
    const before = await storedRootsOf(targetId, M2);
    const added = await insertReceivedEvaluation(sourceId, M2, personB, "20", Date.now());

    const { response } = await previewAndCommit(browser, targetId, [
      { ...substitutionItem(sourceId), expectedVersion: 1 },
    ]);

    expect(response.status).toBe(200);
    expect((await response.json<{ data: CommitData }>()).data).toMatchObject({
      settings: [expect.objectContaining({ version: 2 })],
      completion: "COMPLETED",
    });
    const versions = await versionsOf(targetId);
    expect(versions[1]).toMatchObject({ trigger_completed_at: expect.any(Number) });
    expect(before).toEqual([expect.objectContaining({ recipient_key: `USER:${personA}` })]);
    expect(await storedRootsOf(targetId, M2)).toEqual([
      ...before,
      expect.objectContaining({
        substitution_source_ledger_entry_id: added,
        recipient_key: `USER:${personB}`,
        delta_amount: "10",
        monthly_evaluation_setting_version_id: versions[1]!.id,
      }),
    ]);
  });

  it("予算に届いたら組の分配の途中で未完了を返し、同じキーの再送と日次Cronで続きを進める", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    for (let count = 0; count < 30; count += 1) {
      await insertReceivedEvaluation(sourceId, M2, await insertUser(), "2");
    }

    const { response, send, idempotencyKey } = await previewAndCommit(browser, targetId, [
      substitutionItem(sourceId),
    ]);

    expect(response.status).toBe(201);
    expect((await response.json<{ data: CommitData }>()).data).toMatchObject({
      completion: "INCOMPLETE",
      lastCompletedMonth: null,
    });
    // 組は1回の確定で全部作り、組ごとの分配が予算に届く。
    expect(await storedRootsOf(targetId, M2)).toHaveLength(30);
    const stored = (await storedResultOf(userId, idempotencyKey))!;
    const afterFirst = await followUpCountOf(stored.id);
    expect(afterFirst).toBeGreaterThan(0);

    const resent = await send();

    expect(resent.status).toBe(201);
    const afterResend = await followUpCountOf(stored.id);
    expect(afterResend).toBeGreaterThan(0);
    expect(afterResend).toBeLessThan(afterFirst);

    await runCron();

    expect(await followUpCountOf(stored.id)).toBe(0);
    expect(await storedResultOf(userId, idempotencyKey)).toMatchObject({
      follow_up_pending: 0,
      expires_at: expect.any(Number),
    });
    const completed = await send();
    expect(completed.status).toBe(201);
    expect((await completed.json<{ data: CommitData }>()).data).toMatchObject({
      completion: "COMPLETED",
      lastCompletedMonth: M2,
    });
  });

  it("元評価の初回の分配が残る間は、その元評価から後の組を作らずに待ち、分配の後に日次Cronで組を作る", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const [personA, personB] = [await insertUser(), await insertUser()];
    await insertReceivedEvaluation(sourceId, M2, personA, "10", Date.now() - 2_000);
    const pending = await insertReceivedEvaluation(sourceId, M2, personB, "20");
    await insertPendingFollowUp(userId, [pending]);

    const { response, send, idempotencyKey } = await previewAndCommit(browser, targetId, [
      substitutionItem(sourceId),
    ]);

    expect(response.status).toBe(201);
    expect((await response.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    expect(await rootKeysOf(targetId)).toEqual([`USER:${personA}=5`]);
    // 段階1の対象はないため、待つ間も段階1を終えたことは記録する。
    expect((await versionsOf(targetId))[0]).toMatchObject({
      trigger_corrections_completed_at: expect.any(Number),
      trigger_completed_at: null,
    });

    await finishPendingFollowUps([pending]);
    await runCron();

    expect(await rootKeysOf(targetId)).toEqual([`USER:${personA}=5`, `USER:${personB}=10`]);
    expect((await versionsOf(targetId))[0]).toMatchObject({
      trigger_completed_at: expect.any(Number),
    });
    expect(await storedResultOf(userId, idempotencyKey)).toMatchObject({ follow_up_pending: 0 });
    const resent = await send();
    expect((await resent.json<{ data: CommitData }>()).data.completion).toBe("COMPLETED");
  });

  it("根が1,000を超える組は、最初の根を元取引に保ったまま回をまたいで作り、根が揃うまで分配しない", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const personA = await insertUser();
    const evaluation = await insertReceivedEvaluation(sourceId, M2, personA, "1");
    await insertUnclaimedCredits(sourceId, evaluation, 1_000);
    // 代用元の月を付与先にする未完了の契機がある間は、組を作らずに待つ。
    const sourceVersion = await insertSetting(sourceId, M2, userId, { mode: "DIRECT" });
    await insertOpenTrigger(sourceVersion);
    const { response, send } = await previewAndCommit(browser, targetId, [
      substitutionItem(sourceId, M2, "1"),
    ]);
    expect((await response.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    expect(await storedRootsOf(targetId, M2)).toEqual([]);
    await env.DB.prepare(
      "UPDATE correction_trigger SET completed_at = 1 WHERE monthly_evaluation_setting_version_id = ?",
    )
      .bind(sourceVersion)
      .run();
    const triggerId = await triggerIdOf((await versionsOf(targetId))[0]!.id as string);

    // 読み出し2回と1回分の確定だけの予算では、受取先キーの順の最初の1,000根を作って止まる。
    expect(await advanceTriggerWithin(triggerId, 4)).toBe("INCOMPLETE");

    const partial = await storedRootsOf(targetId, M2);
    expect(partial).toHaveLength(1_000);
    const originId = partial[0]!.id;
    expect(partial[0]!.recipient_key).toBe(`USER:${personA}`);
    expect(new Set(partial.map(({ origin_ledger_entry_id }) => origin_ledger_entry_id))).toEqual(
      new Set([originId]),
    );
    expect(await followUpOriginIds()).toEqual([originId]);
    // 根を作る契機が終わるまでは、組の分配を始めない。
    expect(await advanceDistributionOf(originId)).toBe("INCOMPLETE");

    const resumed = await send();

    expect((await resumed.json<{ data: CommitData }>()).data.completion).toBe("COMPLETED");
    const roots = await storedRootsOf(targetId, M2);
    expect(roots).toHaveLength(1_001);
    expect(new Set(roots.map(({ origin_ledger_entry_id }) => origin_ledger_entry_id))).toEqual(
      new Set([originId]),
    );
    expect(await originAxesOf(originId)).toEqual([
      { evaluation_criterion_id: sourceId, kind: "SUBSTITUTION_SOURCE" },
    ]);
    expect(await followUpOriginIds()).toEqual([]);
  });

  it("段階1の対象がある契機は未完了のまま残り、位置が後の契機は代用元の軸の閉包が決まるまで組を作らない", async () => {
    const { browser, targetId, sourceId } = await setUpTargetAndSource();
    // 付与先の月に採用中の直接評価があるため、代用評価への切替は段階1で訂正する対象を持つ。
    await insertReceivedEvaluation(targetId, M2, await insertUser(), "7");
    await insertReceivedEvaluation(sourceId, M2, await insertUser(), "10");
    const { response } = await previewAndCommit(browser, targetId, [substitutionItem(sourceId)]);
    expect((await response.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    expect((await versionsOf(targetId))[0]).toMatchObject({
      trigger_corrections_completed_at: null,
      trigger_completed_at: null,
    });
    expect(await storedRootsOf(targetId, M2)).toEqual([]);
    // 閉包が未計算の前の契機は、どの代用元の軸も変え得るため、後の契機を待たせる。
    const laterTarget = await setUpTargetAndSource();
    await insertReceivedEvaluation(laterTarget.sourceId, M2, await insertUser(), "10");

    const later = await previewAndCommit(laterTarget.browser, laterTarget.targetId, [
      substitutionItem(laterTarget.sourceId),
    ]);

    expect((await later.response.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    expect(await storedRootsOf(laterTarget.targetId, M2)).toEqual([]);
  });

  it("位置が後の元取引が先に確定していれば、時刻を取り直しても逆転する間は組を作らずに未完了とする", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const personA = await insertUser();
    await insertReceivedEvaluation(sourceId, M2, personA, "10");
    const sourceVersion = await insertSetting(sourceId, M2, userId, { mode: "DIRECT" });
    await insertOpenTrigger(sourceVersion);
    const { send } = await previewAndCommit(browser, targetId, [substitutionItem(sourceId)]);
    // 契機が組を作る前に、組の確定の時刻より位置が後の元取引が確定した。
    const later = await insertLedgerEntry({
      evaluationCriterionId: sourceId,
      evaluationMonth: M2,
      createdAt: Date.now() + DAY_MS,
    });
    await env.DB.prepare(
      "UPDATE correction_trigger SET completed_at = 1 WHERE monthly_evaluation_setting_version_id = ?",
    )
      .bind(sourceVersion)
      .run();

    const inverted = await send();

    expect((await inverted.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    expect(await storedRootsOf(targetId, M2)).toEqual([]);

    await env.DB.prepare("DELETE FROM point_ledger_entry WHERE id = ?").bind(later).run();
    const resumed = await send();

    expect((await resumed.json<{ data: CommitData }>()).data.completion).toBe("COMPLETED");
    expect(await rootKeysOf(targetId)).toEqual([`USER:${personA}=5`]);
  });
});

// --------------------------------------------------

/**
 * D1から読む、代用評価の根の行。
 */
interface StoredRoot {
  id: string;
  origin_ledger_entry_id: string;
  target_ledger_entry_id: string;
  substitution_source_ledger_entry_id: string;
  monthly_evaluation_setting_version_id: string;
  correction_trigger_id: string | null;
  recipient_key: string;
  user_id: string | null;
  received_at: number | null;
  recipient_type: string | null;
  delta_amount: string;
  is_correction: number;
  affects_evaluation_total: number;
  evaluation_at: string | null;
  actor_user_id: string | null;
  request_id: string | null;
  created_at: number;
}

/**
 * 本人の、受け取った額の半分を配る自動分配の設定を、軸を割合1ずつで構成するパッケージで入れる。
 */
async function registerSetting(
  actorId: string,
  userId: string,
  criterionIds: string[],
): Promise<void> {
  const pointPackageId = await insertPointPackage(actorId, [
    {
      effectiveAt: 0,
      components: criterionIds.map((id) => ({ type: "AXIS" as const, id, weight: 1 })),
    },
  ]);
  await insertAutoDistributionSetting({
    userId,
    distributionValue: "50",
    targets: [{ pointPackageId, weight: 1 }],
    effectiveAt: 0,
  });
}

/**
 * 元評価から、本人が決まっていない別々の宛先へ1ずつの分配の受取の行を、件数分まとめて入れる。
 * 宛先のURL候補は、受取先キーの順と入れた順がそろうよう、連番を0埋めにする。
 */
async function insertUnclaimedCredits(
  criterionId: string,
  originLedgerEntryId: string,
  count: number,
): Promise<void> {
  await env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ?3 - 1),
    credits(id, url) AS (
      SELECT 'ledger_bulk-' || ?4 || '-' || printf('%04d', i), 'https://bulk.example/' || ?4 || '/' || printf('%04d', i) FROM n
    )
    INSERT INTO point_ledger_entry
      (id, entry_type, evaluation_criterion_id, delta_amount, affects_evaluation_total, evaluation_month, created_at,
       origin_ledger_entry_id, target_ledger_entry_id, parent_ledger_entry_id, recipient_key, recipient_type, recipient_profile_urls)
    SELECT id, 'DISTRIBUTION_CREDIT', ?1, '1', 1, ?5, ?6, ?2, id, ?2, 'URL:' || json_array(url), 'URL', json_array(url)
    FROM credits`,
  )
    .bind(criterionId, originLedgerEntryId, count, crypto.randomUUID(), M2, Date.now() - 1_000)
    .run();
}

/**
 * 付与先の月の代用評価の根を、確定日時・IDの順にD1から読む。
 */
async function storedRootsOf(criterionId: string, evaluationMonth: string) {
  const { results } = await env.DB.prepare(
    `SELECT id, origin_ledger_entry_id, target_ledger_entry_id, substitution_source_ledger_entry_id,
      monthly_evaluation_setting_version_id, correction_trigger_id, recipient_key, user_id, received_at,
      recipient_type, delta_amount, is_correction, affects_evaluation_total, evaluation_at, actor_user_id,
      request_id, created_at
    FROM point_ledger_entry
    WHERE evaluation_criterion_id = ? AND evaluation_month = ? AND entry_type = 'SUBSTITUTION_EVALUATION'
    ORDER BY created_at, id`,
  )
    .bind(criterionId, evaluationMonth)
    .all<StoredRoot>();
  return results;
}

/**
 * 付与先の月の代用評価の根を、`受取先キー=額`の形で確定日時・IDの順に読む。
 */
async function rootKeysOf(criterionId: string): Promise<string[]> {
  return (await storedRootsOf(criterionId, M2)).map(
    ({ recipient_key, delta_amount }) => `${recipient_key}=${delta_amount}`,
  );
}

/**
 * 根の額を、受取先キーごとに合計する。
 */
function totalsByRecipientOf(roots: readonly StoredRoot[]): Record<string, string> {
  const totals = new Map<string, bigint>();
  for (const { recipient_key, delta_amount } of roots) {
    totals.set(recipient_key, (totals.get(recipient_key) ?? 0n) + toTicks(delta_amount));
  }
  return Object.fromEntries([...totals].map(([key, ticks]) => [key, formatTicks(ticks)]));
}

/**
 * 元取引の分配の受取を、`分配元の受取先キー>受取先キー=額`の形で並べて読む。
 */
async function creditsOf(originLedgerEntryId: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT parent.recipient_key AS from_key, credit.recipient_key AS to_key, credit.delta_amount
    FROM point_ledger_entry AS credit
    JOIN point_ledger_entry AS parent ON parent.id = credit.parent_ledger_entry_id
    WHERE credit.origin_ledger_entry_id = ? AND credit.entry_type = 'DISTRIBUTION_CREDIT'`,
  )
    .bind(originLedgerEntryId)
    .all<{ from_key: string; to_key: string; delta_amount: string }>();
  return results
    .map(({ from_key, to_key, delta_amount }) => `${from_key}>${to_key}=${delta_amount}`)
    .toSorted();
}

/**
 * 元取引が計算元に使った軸の行を、種類・軸のIDの順にD1から読む。
 */
async function originAxesOf(originLedgerEntryId: string) {
  const { results } = await env.DB.prepare(
    `SELECT evaluation_criterion_id, kind FROM ledger_origin_axis
    WHERE origin_ledger_entry_id = ? ORDER BY kind, evaluation_criterion_id`,
  )
    .bind(originLedgerEntryId)
    .all();
  return results;
}

/**
 * 本人と評価軸の口座の残高と累計評価額をD1から読む。
 */
function accountOf(userId: string, evaluationCriterionId: string) {
  return env.DB.prepare(
    "SELECT balance, evaluation_total FROM point_account WHERE user_id = ? AND evaluation_criterion_id = ?",
  )
    .bind(userId, evaluationCriterionId)
    .first();
}

/**
 * 冪等性の結果に残る続きの行の数をD1から読む。
 */
async function followUpCountOf(idempotencyResultId: string): Promise<number> {
  return (await env.DB.prepare(
    "SELECT count(*) AS count FROM ledger_follow_up WHERE idempotency_result_id = ?",
  )
    .bind(idempotencyResultId)
    .first<number>("count"))!;
}

/**
 * 全体の続きの元取引のIDをD1から読む。
 */
async function followUpOriginIds(): Promise<string[]> {
  const { results } = await env.DB.prepare(
    "SELECT origin_ledger_entry_id FROM ledger_follow_up ORDER BY reference_at, origin_ledger_entry_id",
  ).all<{ origin_ledger_entry_id: string }>();
  return results.map(({ origin_ledger_entry_id }) => origin_ledger_entry_id);
}

/**
 * 月別設定のバージョンの契機のIDをD1から読む。
 */
async function triggerIdOf(versionId: string): Promise<string> {
  return (await env.DB.prepare(
    "SELECT id FROM correction_trigger WHERE monthly_evaluation_setting_version_id = ?",
  )
    .bind(versionId)
    .first<string>("id"))!;
}

/**
 * 契機を、指定したD1の呼び出しの上限の1回のWorker実行の分だけ直接進める。
 */
function advanceTriggerWithin(triggerId: string, limit: number) {
  const db = new CountingD1Database(env.DB);
  return advanceCorrectionTrigger(
    { corrections: new D1CorrectionTriggerRepository(drizzle(db)), clock: Date.now },
    triggerId,
    d1CallBudgetOf(db, limit),
    Date.now(),
  );
}

/**
 * 元取引の分配を、1回のWorker実行の分だけ直接進める。
 */
function advanceDistributionOf(originLedgerEntryId: string) {
  const db = new CountingD1Database(env.DB);
  const database = drizzle(db);
  return advanceDistribution(
    {
      distributions: new D1DistributionRepository(database),
      pointPackages: new D1PointPackageRepository(database),
      logWriter: { write: () => {}, audit: () => {} },
      logContext: { environment: "local" },
    },
    { originLedgerEntryId },
    d1CallBudgetOf(db),
    Date.now(),
  );
}

/**
 * 日次Cronを、今の時刻で1回実行する。
 */
async function runCron(): Promise<void> {
  await worker.scheduled(createScheduledController({ scheduledTime: Date.now() }), env);
}
