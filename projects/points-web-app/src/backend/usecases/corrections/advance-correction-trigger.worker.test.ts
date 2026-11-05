import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { recipientKeyOf } from "../../domain/distribution/recipient-key";
import { formatTicks, toTicks } from "../../domain/money/amount-ticks";
import type { RecipientInput } from "../../domain/recipients/recipient-input";
import {
  type SubstitutionContribution,
  substitutionRootsOf,
} from "../../domain/substitution/substitution-roots";
import {
  accountOf,
  advanceDistributionWithin,
  advanceTriggerWithin,
  commitUntilCompleted,
  creditsOf,
  insertUnclaimedCredits,
  registerEvaluation,
  registerSetting,
  runCron,
  triggerIdOf,
  triggerStateOf,
} from "../../test/support/corrections";
import {
  insertAdminMember,
  insertEvaluationCriterion,
} from "../../test/support/evaluation-criteria";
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
  M1,
  M2,
  PENDING_KEY,
  previewAndCommit,
  setUpTargetAndSource,
  storedResultOf,
  substitutionItem,
  versionsOf,
} from "../../test/support/monthly-evaluation-settings";
import { insertLedgerEntry, insertPointAccount } from "../../test/support/point-ledger";
import { claimForTest } from "../../test/support/receipts";
import { insertUser } from "../../test/support/user-rows";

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
    expect(await advanceDistributionWithin(originId)).toBe("INCOMPLETE");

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

  it("根が1,000を超える組を作る途中に代用元の軸を変え得る契機ができても、その組は作り終え、組の分配の後に両方の契機を完了する", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const otherId = await insertEvaluationCriterion({ updatedByUserId: userId });
    await insertAdminMember(sourceId, userId);
    const [personA, personB] = [await insertUser(), await insertUser()];
    await insertReceivedEvaluation(sourceId, M1, personB, "10", Date.now() - 2_000);
    const evaluation = await insertReceivedEvaluation(sourceId, M2, personA, "1");
    await insertUnclaimedCredits(sourceId, evaluation, 1_000);
    const sourceVersion = await insertSetting(sourceId, M2, userId, { mode: "DIRECT" });
    await insertOpenTrigger(sourceVersion);
    await previewAndCommit(browser, targetId, [substitutionItem(sourceId, M2, "1")]);
    await env.DB.prepare(
      "UPDATE correction_trigger SET completed_at = 1 WHERE monthly_evaluation_setting_version_id = ?",
    )
      .bind(sourceVersion)
      .run();
    const triggerId = await triggerIdOf((await versionsOf(targetId))[0]!.id as string);
    expect(await advanceTriggerWithin(triggerId, 4)).toBe("INCOMPLETE");
    const originId = (await storedRootsOf(targetId, M2))[0]!.id;

    // 代用元の別の月を代用評価へ切り替える契機は、閉包に代用元の軸を持ち、作り途中の組の続きで待つ。
    const { response } = await previewAndCommit(browser, sourceId, [
      substitutionItem(otherId, M1, "1"),
    ]);

    expect((await response.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    // 根を作り終えるまでは、組の分配を始めない。
    expect(await advanceDistributionWithin(originId)).toBe("INCOMPLETE");

    await runCron();

    expect(await storedRootsOf(targetId, M2)).toHaveLength(1_001);
    expect(await followUpOriginIds()).toEqual([]);
    expect((await versionsOf(targetId))[0]).toMatchObject({
      trigger_completed_at: expect.any(Number),
    });
    expect(
      (await versionsOf(sourceId)).find(({ evaluation_month }) => evaluation_month === M1),
    ).toMatchObject({ trigger_completed_at: expect.any(Number) });
  });

  it("位置が前で段階1が残る契機の閉包が未計算か代用元の軸を含む間は組を作らず、含まなければ組を作る", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const personA = await insertUser();
    await insertReceivedEvaluation(sourceId, M2, personA, "10");
    const otherId = await insertEvaluationCriterion({ updatedByUserId: userId });
    const earlierTrigger = await insertOpenTrigger(
      await insertSetting(otherId, M2, userId, { mode: "DIRECT" }),
    );
    const closureOf = (evaluationCriterionId: string) =>
      env.DB.prepare("UPDATE correction_trigger SET closure = ? WHERE id = ?")
        .bind(JSON.stringify([{ evaluationCriterionId, from: { at: 0, id: "" } }]), earlierTrigger)
        .run();

    // 閉包が未計算の前の契機は、どの代用元の軸も変え得る。
    const { response, send } = await previewAndCommit(browser, targetId, [
      substitutionItem(sourceId),
    ]);

    expect((await response.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    expect(await storedRootsOf(targetId, M2)).toEqual([]);

    await closureOf(sourceId);
    const containing = await send();

    expect((await containing.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    expect(await storedRootsOf(targetId, M2)).toEqual([]);

    await closureOf(otherId);
    const resumed = await send();

    expect((await resumed.json<{ data: CommitData }>()).data.completion).toBe("COMPLETED");
    expect(await rootKeysOf(targetId)).toEqual([`USER:${personA}=5`]);
  });

  it("位置が後の契機の段階1が代用元の評価を変え得る間は組を作らず、その訂正の後の額で組を作り、作り終えた組には根を足さない", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const [weightId, formerId, latterId] = [
      await insertEvaluationCriterion({ updatedByUserId: userId }),
      await insertEvaluationCriterion({ updatedByUserId: userId }),
      await insertEvaluationCriterion({ updatedByUserId: userId }),
    ];
    await insertAdminMember(weightId, userId);
    const [personR, personP, personU, personV] = [
      await insertUser(),
      await insertUser(),
      await insertUser(),
      await insertUser(),
    ];
    // 重みの軸の月は、Vさんを評価した軸の代用評価から、Uさんを評価した軸の代用評価へ切り替えてある。
    await insertReceivedEvaluation(formerId, M2, personV, "10", Date.now() - 60_000);
    await insertReceivedEvaluation(latterId, M2, personU, "10", Date.now() - 60_000);
    await commitUntilCompleted(browser, weightId, [substitutionItem(formerId, M2, "1")]);
    await commitUntilCompleted(browser, weightId, [
      { ...substitutionItem(latterId, M2, "1"), expectedVersion: 1 },
    ]);
    // RさんとPさんは、受け取った額の半分を重みの軸で配る。
    await registerSetting(userId, personR, [weightId]);
    await registerSetting(userId, personP, [weightId]);
    const first = await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personR,
      amount: "20",
    });
    expect(await creditsOf(first.id)).toEqual([`USER:${personR}>USER:${personU}=10`]);
    const second = await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personP,
      amount: "100",
      distributes: false,
    });
    const { response: substituted } = await previewAndCommit(browser, targetId, [
      substitutionItem(sourceId, M2, "1"),
    ]);
    expect((await substituted.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");

    // 位置が後の契機が重みの軸をVさんの軸の代用評価へ戻し、代用元の評価の受取先をUさんからVさんへ替える。
    const { response: restored, send: resendRestored } = await previewAndCommit(browser, weightId, [
      { ...substitutionItem(formerId, M2, "1"), expectedVersion: 2 },
    ]);
    expect((await restored.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    expect(await advanceDistributionWithin(second.id)).toBe("COMPLETED");
    expect(await creditsOf(second.id)).toEqual([`USER:${personP}>USER:${personU}=50`]);
    // 位置が後の契機は、同じキーの再送で先に完了し、作り終えた組にVさんの根を訂正で足す。
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const { data } = await (await resendRestored()).json<{ data: CommitData }>();
      if (data.completion === "COMPLETED") break;
    }
    expect((await versionsOf(weightId))[2]).toMatchObject({
      trigger_completed_at: expect.any(Number),
    });

    await runCron();

    expect((await versionsOf(targetId))[0]).toMatchObject({
      trigger_completed_at: expect.any(Number),
    });
    // 最初から重みの軸がVさんの軸の代用評価だった場合と同じく、Uさんは付与先で何も受け取らない。
    expect(await accountOf(personU, targetId)).toEqual({ balance: "0", evaluation_total: "0" });
    // Vさんの根は組ごとに1つで、根10・50と、RさんとPさんからの分配10・50を受け取る。
    const rootsOfV = (await storedRootsOf(targetId, M2)).filter(
      ({ id, target_ledger_entry_id, recipient_key }) =>
        id === target_ledger_entry_id && recipient_key === `USER:${personV}`,
    );
    expect(rootsOfV).toHaveLength(2);
    expect(await accountOf(personV, targetId)).toEqual({
      balance: "120",
      evaluation_total: "120",
    });
    expect(await accountOf(personR, targetId)).toEqual({ balance: "10", evaluation_total: "20" });
    expect(await accountOf(personP, targetId)).toEqual({ balance: "50", evaluation_total: "100" });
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

  it("契機の確定の後、組を作る前に元評価の宛先を受領すると、受領した本人の根で組を作り、最初から本人の場合と同じ額を反映する", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const personB = await insertUser();
    const destination = recipientKeyOf({
      type: "PROVIDER_ACCOUNT",
      provider: "github",
      providerAccountId: crypto.randomUUID(),
    });
    await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId,
      recipientKey: destination,
      amount: "100",
    });
    // 代用元の月を付与先にする未完了の契機（段階1は完了）がある間は、組を作らずに待つ。
    const sourceVersion = await insertSetting(sourceId, M2, userId, { mode: "DIRECT" });
    const blockingTrigger = await insertOpenTrigger(sourceVersion);
    await env.DB.prepare("UPDATE correction_trigger SET corrections_completed_at = 1 WHERE id = ?")
      .bind(blockingTrigger)
      .run();
    const { response, send } = await previewAndCommit(browser, targetId, [
      substitutionItem(sourceId, M2, "1"),
    ]);
    expect((await response.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    expect(await storedRootsOf(targetId, M2)).toEqual([]);

    // 付与先の契機の基準時刻より後に、Bさんが元評価の宛先を受領する。
    const receipt = await claimForTest({ userId: personB, recipientKeys: [destination] });
    for (let attempt = 0; attempt < 10; attempt += 1) {
      if ((await advanceTriggerWithin(receipt.triggerId, 50)) === "COMPLETED") break;
    }
    expect(await triggerStateOf(receipt.triggerId)).toMatchObject({
      completed_at: expect.any(Number),
    });
    await env.DB.prepare("UPDATE correction_trigger SET completed_at = 1 WHERE id = ?")
      .bind(blockingTrigger)
      .run();

    const resumed = await send();

    expect((await resumed.json<{ data: CommitData }>()).data.completion).toBe("COMPLETED");
    expect(await storedRootsOf(targetId, M2)).toEqual([
      expect.objectContaining({ recipient_key: `USER:${personB}`, user_id: personB }),
    ]);
    expect(await accountOf(personB, targetId)).toEqual({
      balance: "100",
      evaluation_total: "100",
    });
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
