import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  accountOf,
  advanceDistributionWithin,
  advanceTriggerWithin,
  clearLogEntries,
  commitUntilCompleted,
  correctionRowsOf,
  creditsOf,
  currentTargetsOf,
  insertUnclaimedCredits,
  logEntries,
  nextPositionAt,
  registerEvaluation,
  registerSetting,
  runCron,
  triggerIdOf,
  triggerStateOf,
} from "../../test/support/corrections";
import {
  insertAdminMember,
  insertEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import {
  closeOpenCorrectionTriggers,
  type CommitData,
  directItem,
  finishPendingFollowUps,
  insertSourceCredit,
  M2,
  previewAndCommit,
  setUpTargetAndSource,
  substitutionItem,
  versionsOf,
} from "../../test/support/monthly-evaluation-settings";
import { insertPointAccount } from "../../test/support/point-ledger";
import { insertUser } from "../../test/support/user-rows";

beforeEach(async () => {
  // 日次Cronと掃き出しは全体の契機と続きを見るため、前のテストの契機と続きを残さない。
  await closeOpenCorrectionTriggers();
  await env.DB.prepare("DELETE FROM ledger_follow_up").run();
  clearLogEntries();
});

/**
 * 月別設定の確定（`PATCH`）が作る訂正の契機の、段階1（既存の位置の訂正）を確かめる。
 * 評価は直接評価の登録と同じく初回行・口座・続きの行を確定してから分配のエンジンで配り、確定は試算の検証値で送る。
 * 評価の確定日時は、契機より前の位置になるよう、必要に応じて過去の時刻を指定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#元の分配時点の条件での再計算
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
describe("訂正の契機の段階1（方式・係数・代用元の切替）", () => {
  it("直接評価から代用評価へ切り替えると、直接評価を0へ訂正して分配を取り消し、その後に組を作る", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const [personA, personB, personC] = [
      await insertUser(),
      await insertUser(),
      await insertUser(),
    ];
    // Aさんは受け取った付与先のポイントの半分を、付与先の累計評価額を持つCさんへ配る。
    await insertPointAccount({
      userId: personC,
      evaluationCriterionId: targetId,
      balance: "10",
      evaluationTotal: "10",
    });
    await registerSetting(userId, personA, [targetId]);
    const direct = await registerEvaluation({
      criterionId: targetId,
      evaluationMonth: M2,
      userId: personA,
      amount: "100",
    });
    expect(direct.completion).toBe("COMPLETED");
    expect(await accountOf(personA, targetId)).toEqual({ balance: "50", evaluation_total: "100" });
    expect(await accountOf(personC, targetId)).toEqual({ balance: "60", evaluation_total: "60" });
    await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personB,
      amount: "20",
    });

    const data = await commitUntilCompleted(browser, targetId, [substitutionItem(sourceId)]);

    expect(data).toMatchObject({ completion: "COMPLETED", lastCompletedMonth: M2 });
    const [version] = await versionsOf(targetId);
    const triggerId = await triggerIdOf(version!.id as string);
    // 直接評価の根は登録額の分だけ減らし、分配は引き落としと受取をどちらも0へ戻す。
    expect(await currentTargetsOf(direct.id)).toEqual(
      [
        `DIRECT_EVALUATION ->USER:${personA}=0`,
        `DISTRIBUTION_DEBIT USER:${personA}>USER:${personA}=0`,
        `DISTRIBUTION_CREDIT USER:${personA}>USER:${personC}=0`,
      ].toSorted(),
    );
    expect(await correctionRowsOf(triggerId)).toEqual(
      [
        `DIRECT_EVALUATION USER:${personA}=-100`,
        `DISTRIBUTION_DEBIT USER:${personA}=50`,
        `DISTRIBUTION_CREDIT USER:${personC}=-50`,
      ].toSorted(),
    );
    const rootCorrection = await env.DB.prepare(
      `SELECT is_correction, target_ledger_entry_id, previous_ledger_entry_id, monthly_evaluation_setting_version_id, user_id
      FROM point_ledger_entry WHERE correction_trigger_id = ? AND entry_type = 'DIRECT_EVALUATION'`,
    )
      .bind(triggerId)
      .first();
    expect(rootCorrection).toEqual({
      is_correction: 1,
      target_ledger_entry_id: direct.id,
      previous_ledger_entry_id: direct.id,
      monthly_evaluation_setting_version_id: version!.id,
      user_id: personA,
    });
    expect(await accountOf(personA, targetId)).toEqual({ balance: "0", evaluation_total: "0" });
    expect(await accountOf(personC, targetId)).toEqual({ balance: "10", evaluation_total: "10" });
    // 段階1の後に、代用元の評価から組を作る。
    expect(await accountOf(personB, targetId)).toEqual({ balance: "10", evaluation_total: "10" });
    // 評価結果一覧では、切替前の直接評価を初回額のまま、現在額0で返す。
    const response = await sendJson(
      browser,
      "QUERY",
      `/api/v1/evaluation-criteria/${targetId}/evaluations`,
      {},
    );
    const { data: evaluations } = await response.json<{ data: Record<string, unknown>[] }>();
    expect(
      evaluations.find(({ firstLedgerEntryId }) => firstLedgerEntryId === direct.id),
    ).toMatchObject({ initialAmount: "100", currentAmount: "0" });
    const state = (await triggerStateOf(triggerId))!;
    expect(state).toMatchObject({
      sweep_origin_ledger_entry_id: direct.id,
      corrections_completed_at: expect.any(Number),
    });
    // 閉包は付与先の軸を最初の訂正の対象の位置からとし、Aさんの分配は付与先の軸を読むだけのため広がらない。
    expect(JSON.parse(state.closure!)).toEqual([
      { evaluationCriterionId: targetId, from: { at: expect.any(Number), id: direct.id } },
    ]);
  });

  it("係数を変えると、組の根を差額で訂正し、組の分配は新しい根の額で計算し直した結果との差額で訂正する", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const [personA, personB, personC, personD] = [
      await insertUser(),
      await insertUser(),
      await insertUser(),
      await insertUser(),
    ];
    await insertPointAccount({
      userId: personC,
      evaluationCriterionId: targetId,
      balance: "10",
      evaluationTotal: "10",
    });
    await insertPointAccount({
      userId: personD,
      evaluationCriterionId: targetId,
      balance: "40",
      evaluationTotal: "40",
    });
    const base = Date.now() - 60_000;
    const evaluationOfA = await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personA,
      amount: "200",
      createdAt: base,
    });
    await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personB,
      amount: "1",
      createdAt: base + 1,
    });
    // Aさんの設定は代用元の評価の後に始め、付与先のポイントだけを付与先の重み（C10・D40）で半分配る。
    await registerSetting(userId, personA, [targetId], { effectiveAt: base + 2 });
    await commitUntilCompleted(browser, targetId, [substitutionItem(sourceId)]);
    const groupOfA = await groupOriginOf(targetId, evaluationOfA.id);
    expect(await currentTargetsOf(groupOfA)).toEqual(
      [
        `SUBSTITUTION_EVALUATION ->USER:${personA}=100`,
        `DISTRIBUTION_DEBIT USER:${personA}>USER:${personA}=-50`,
        `DISTRIBUTION_CREDIT USER:${personA}>USER:${personC}=10`,
        `DISTRIBUTION_CREDIT USER:${personA}>USER:${personD}=40`,
      ].toSorted(),
    );

    await commitUntilCompleted(browser, targetId, [
      { ...substitutionItem(sourceId, M2, "0.3"), expectedVersion: 1 },
    ]);

    const versions = await versionsOf(targetId);
    const triggerId = await triggerIdOf(versions[1]!.id as string);
    // 根は初回＋100と訂正−40で現在額60とし、60の半分30を当時の重みで配り直した結果との差額だけを書く。
    expect(await currentTargetsOf(groupOfA)).toEqual(
      [
        `SUBSTITUTION_EVALUATION ->USER:${personA}=60`,
        `DISTRIBUTION_DEBIT USER:${personA}>USER:${personA}=-30`,
        `DISTRIBUTION_CREDIT USER:${personA}>USER:${personC}=6`,
        `DISTRIBUTION_CREDIT USER:${personA}>USER:${personD}=24`,
      ].toSorted(),
    );
    // Bさんの根は0.5倍も0.3倍も0のため、差額0の訂正の行を書く。
    expect(await correctionRowsOf(triggerId)).toEqual(
      [
        `SUBSTITUTION_EVALUATION USER:${personA}=-40`,
        `SUBSTITUTION_EVALUATION USER:${personB}=0`,
        `DISTRIBUTION_DEBIT USER:${personA}=20`,
        `DISTRIBUTION_CREDIT USER:${personC}=-4`,
        `DISTRIBUTION_CREDIT USER:${personD}=-16`,
      ].toSorted(),
    );
    const { results: rootVersions } = await env.DB.prepare(
      `SELECT DISTINCT monthly_evaluation_setting_version_id AS version_id FROM point_ledger_entry
      WHERE correction_trigger_id = ? AND entry_type = 'SUBSTITUTION_EVALUATION'`,
    )
      .bind(triggerId)
      .all();
    expect(rootVersions).toEqual([{ version_id: versions[1]!.id }]);
    expect(await accountOf(personA, targetId)).toEqual({ balance: "30", evaluation_total: "60" });
    expect(await accountOf(personC, targetId)).toEqual({ balance: "16", evaluation_total: "16" });
    expect(await accountOf(personD, targetId)).toEqual({ balance: "64", evaluation_total: "64" });
  });

  it("代用元を変えると旧い代用元の組を0にして新しい代用元の組を作り、戻すと旧い組を計算し直す", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const otherSourceId = await insertEvaluationCriterion({ updatedByUserId: userId });
    const personA = await insertUser();
    const base = Date.now() - 60_000;
    const evaluation = await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personA,
      amount: "10",
      createdAt: base,
    });
    const otherEvaluation = await registerEvaluation({
      criterionId: otherSourceId,
      evaluationMonth: M2,
      userId: personA,
      amount: "30",
      createdAt: base + 1,
    });
    await commitUntilCompleted(browser, targetId, [substitutionItem(sourceId)]);
    const group = await groupOriginOf(targetId, evaluation.id);

    await commitUntilCompleted(browser, targetId, [
      { ...substitutionItem(otherSourceId), expectedVersion: 1 },
    ]);

    const otherGroup = await groupOriginOf(targetId, otherEvaluation.id);
    expect(await currentTargetsOf(group)).toEqual([`SUBSTITUTION_EVALUATION ->USER:${personA}=0`]);
    expect(await currentTargetsOf(otherGroup)).toEqual([
      `SUBSTITUTION_EVALUATION ->USER:${personA}=15`,
    ]);
    expect(await accountOf(personA, targetId)).toEqual({ balance: "15", evaluation_total: "15" });

    await commitUntilCompleted(browser, targetId, [
      { ...substitutionItem(sourceId), expectedVersion: 2 },
    ]);

    // 旧い組を段階1で戻し、同じ元評価の新しい組は作らない。
    expect(await rootAmountsOf(group)).toEqual(["5", "-5", "5"]);
    expect(await rootAmountsOf(otherGroup)).toEqual(["15", "-15"]);
    expect(await groupOriginsOf(targetId, evaluation.id)).toEqual([group]);
    expect(await accountOf(personA, targetId)).toEqual({ balance: "5", evaluation_total: "5" });
  });

  it("代用評価から直接評価へ戻すと組を0にし、戻した後の直接評価だけを採用して旧い入力は採用しない", async () => {
    const { browser, targetId, sourceId } = await setUpTargetAndSource();
    const personA = await insertUser();
    const base = Date.now() - 60_000;
    const before = await registerEvaluation({
      criterionId: targetId,
      evaluationMonth: M2,
      userId: personA,
      amount: "7",
      createdAt: base,
    });
    const evaluation = await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personA,
      amount: "10",
      createdAt: base + 1,
    });
    await commitUntilCompleted(browser, targetId, [substitutionItem(sourceId)]);
    expect(await accountOf(personA, targetId)).toEqual({ balance: "5", evaluation_total: "5" });

    await commitUntilCompleted(browser, targetId, [directItem(M2, 1)]);

    const group = await groupOriginOf(targetId, evaluation.id);
    expect(await currentTargetsOf(group)).toEqual([`SUBSTITUTION_EVALUATION ->USER:${personA}=0`]);
    expect(await currentTargetsOf(before.id)).toEqual([`DIRECT_EVALUATION ->USER:${personA}=0`]);
    expect(await accountOf(personA, targetId)).toEqual({ balance: "0", evaluation_total: "0" });

    await registerEvaluation({
      criterionId: targetId,
      evaluationMonth: M2,
      userId: personA,
      amount: "3",
    });

    expect(await accountOf(personA, targetId)).toEqual({ balance: "3", evaluation_total: "3" });
    expect(await currentTargetsOf(before.id)).toEqual([`DIRECT_EVALUATION ->USER:${personA}=0`]);
  });
});

/**
 * 訂正が後続の元取引へ連鎖する順序と、訂正と初回の分配の待機を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#元の分配時点の条件での再計算
 */
describe("訂正の契機の段階1（連鎖と待機）", () => {
  it("代用元の月を計算し直すと、それを代用元にする組と、その組の軸を重みに使う後の分配を位置の順に訂正する", async () => {
    const { browser, userId, targetId: middleId, sourceId } = await setUpTargetAndSource();
    const targetId = await insertEvaluationCriterion({ updatedByUserId: userId });
    await insertAdminMember(targetId, userId);
    const laterId = await insertEvaluationCriterion({ updatedByUserId: userId });
    const [personA, personP, personQ] = [
      await insertUser(),
      await insertUser(),
      await insertUser(),
    ];
    // Qさんは付与先の累計評価額30を持ち、Pさんは後の軸で受け取った額の半分を付与先の重みで配る。
    await insertPointAccount({
      userId: personQ,
      evaluationCriterionId: targetId,
      balance: "30",
      evaluationTotal: "30",
    });
    await registerSetting(userId, personP, [targetId]);
    await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personA,
      amount: "20",
      createdAt: Date.now() - 60_000,
    });
    await commitUntilCompleted(browser, middleId, [substitutionItem(sourceId)]);
    await commitUntilCompleted(browser, targetId, [substitutionItem(middleId, M2, "1")]);
    expect(await accountOf(personA, targetId)).toEqual({ balance: "10", evaluation_total: "10" });
    // Pさんの12は、付与先の重み（A10・Q30）で3と9に分ける。
    const later = await registerEvaluation({
      criterionId: laterId,
      evaluationMonth: M2,
      userId: personP,
      amount: "24",
    });
    expect(await creditsOf(later.id)).toEqual(
      [`USER:${personP}>USER:${personA}=3`, `USER:${personP}>USER:${personQ}=9`].toSorted(),
    );

    await commitUntilCompleted(browser, middleId, [
      { ...substitutionItem(sourceId, M2, "0.3"), expectedVersion: 1 },
    ]);

    // 中間の軸の組は6、それを代用元にする付与先の組も6になり、Pさんの分配は訂正後の重み（A6・Q30）で2と10に直る。
    expect(await accountOf(personA, middleId)).toEqual({ balance: "6", evaluation_total: "6" });
    expect(await accountOf(personA, targetId)).toEqual({ balance: "6", evaluation_total: "6" });
    expect(await currentTargetsOf(later.id)).toEqual(
      [
        `DIRECT_EVALUATION ->USER:${personP}=24`,
        `DISTRIBUTION_DEBIT USER:${personP}>USER:${personP}=-12`,
        `DISTRIBUTION_CREDIT USER:${personP}>USER:${personA}=2`,
        `DISTRIBUTION_CREDIT USER:${personP}>USER:${personQ}=10`,
      ].toSorted(),
    );
    expect(await accountOf(personA, laterId)).toEqual({ balance: "2", evaluation_total: "2" });
    expect(await accountOf(personQ, laterId)).toEqual({ balance: "10", evaluation_total: "10" });
    const [, version] = await versionsOf(middleId);
    const state = (await triggerStateOf(await triggerIdOf(version!.id as string)))!;
    expect(closureAxesOf(state.closure)).toEqual([middleId, targetId, laterId].toSorted());
    expect(state.sweep_origin_ledger_entry_id).toBe(later.id);
  });

  it("譲渡を受けた人の分配も、その重みに使う軸の組の訂正の後に、累計評価額へ反映しないまま訂正する", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const transferredId = await insertEvaluationCriterion({ updatedByUserId: userId });
    const [personA, personP, personQ] = [
      await insertUser(),
      await insertUser(),
      await insertUser(),
    ];
    // Qさんは付与先の累計評価額30を持ち、Pさんは譲渡で受け取った額の半分を付与先の重みで配る。
    await insertPointAccount({
      userId: personQ,
      evaluationCriterionId: targetId,
      balance: "30",
      evaluationTotal: "30",
    });
    await insertPointAccount({
      userId,
      evaluationCriterionId: transferredId,
      balance: "24",
      evaluationTotal: "24",
    });
    await registerSetting(userId, personP, [targetId]);
    await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personA,
      amount: "20",
      createdAt: Date.now() - 60_000,
    });
    await commitUntilCompleted(browser, targetId, [substitutionItem(sourceId)]);
    const transferBody = {
      evaluationCriterionId: transferredId,
      amount: "24",
      recipientUserId: personP,
    };
    const preview = await sendJson(browser, "QUERY", "/api/v1/me/transfers/preview", transferBody);
    const { validationHash } = (await preview.json<{ data: { validationHash: string } }>()).data;
    const transfer = await sendJson(
      browser,
      "POST",
      "/api/v1/me/transfers",
      { ...transferBody, validationHash },
      { "idempotency-key": crypto.randomUUID() },
    );
    const { firstLedgerEntryId: transferId } = (
      await transfer.json<{ data: { firstLedgerEntryId: string } }>()
    ).data;
    // Pさんの12は、付与先の重み（A10・Q30）で3と9に分ける。
    expect(await creditsOf(transferId)).toEqual(
      [`USER:${personP}>USER:${personA}=3`, `USER:${personP}>USER:${personQ}=9`].toSorted(),
    );

    await commitUntilCompleted(browser, targetId, [
      { ...substitutionItem(sourceId, M2, "0.3"), expectedVersion: 1 },
    ]);

    // 付与先の組は6になり、Pさんの分配は訂正後の重み（A6・Q30）で2と10に直り、譲渡の2行はそのまま残る。
    expect(await accountOf(personA, targetId)).toEqual({ balance: "6", evaluation_total: "6" });
    expect(await currentTargetsOf(transferId)).toEqual(
      [
        `TRANSFER_DEBIT ->USER:${userId}=-24`,
        `TRANSFER_CREDIT ->USER:${personP}=24`,
        `DISTRIBUTION_DEBIT USER:${personP}>USER:${personP}=-12`,
        `DISTRIBUTION_CREDIT USER:${personP}>USER:${personA}=2`,
        `DISTRIBUTION_CREDIT USER:${personP}>USER:${personQ}=10`,
      ].toSorted(),
    );
    expect(await accountOf(personP, transferredId)).toEqual({
      balance: "12",
      evaluation_total: "0",
    });
    expect(await accountOf(personA, transferredId)).toEqual({
      balance: "2",
      evaluation_total: "0",
    });
    expect(await accountOf(personQ, transferredId)).toEqual({
      balance: "10",
      evaluation_total: "0",
    });
  });

  it("訂正の対象の初回の分配が残る間は訂正を待ち、閉包の軸を計算元に含む後の初回の分配は段階1を終えるまで待つ", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const [otherId, laterId] = [
      await insertEvaluationCriterion({ updatedByUserId: userId }),
      await insertEvaluationCriterion({ updatedByUserId: userId }),
    ];
    const [personA, personB, personC, personP, personR, personS] = [
      await insertUser(),
      await insertUser(),
      await insertUser(),
      await insertUser(),
      await insertUser(),
      await insertUser(),
    ];
    await insertPointAccount({
      userId: personC,
      evaluationCriterionId: targetId,
      balance: "10",
      evaluationTotal: "10",
    });
    await insertPointAccount({
      userId: personS,
      evaluationCriterionId: otherId,
      balance: "10",
      evaluationTotal: "10",
    });
    // AさんとPさんは付与先の重みで、Rさんは別の軸の重みで、受け取った額の半分を配る。
    await registerSetting(userId, personA, [targetId]);
    await registerSetting(userId, personP, [targetId]);
    await registerSetting(userId, personR, [otherId]);
    const base = Date.now() - 60_000;
    const direct = await registerEvaluation({
      criterionId: targetId,
      evaluationMonth: M2,
      userId: personA,
      amount: "10",
      createdAt: base,
      distributes: false,
    });
    await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personB,
      amount: "4",
      createdAt: base + 1,
    });

    const { response } = await previewAndCommit(browser, targetId, [substitutionItem(sourceId)]);

    expect((await response.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    const triggerId = await triggerIdOf((await versionsOf(targetId))[0]!.id as string);
    // 閉包は待つ前に計算し、訂正の対象の初回の分配は付与先の軸を配るだけのため広がらない。
    expect(await triggerStateOf(triggerId)).toMatchObject({
      sweep_origin_ledger_entry_id: null,
      corrections_completed_at: null,
    });
    expect(closureAxesOf((await triggerStateOf(triggerId))!.closure)).toEqual([targetId]);
    expect(await correctionRowsOf(triggerId)).toEqual([]);
    const waiting = await registerEvaluation({
      criterionId: laterId,
      evaluationMonth: M2,
      userId: personP,
      amount: "20",
    });
    const independent = await registerEvaluation({
      criterionId: laterId,
      evaluationMonth: M2,
      userId: personR,
      amount: "20",
    });
    expect(waiting.completion).toBe("INCOMPLETE");
    expect(await creditsOf(waiting.id)).toEqual([]);
    expect(independent.completion).toBe("COMPLETED");
    expect(await creditsOf(independent.id)).toEqual([`USER:${personR}>USER:${personS}=10`]);

    // 日次Cronは、契機か続きが完了した間は予算の中で契機と続きを繰り返す。
    // 1回目の実行で、訂正の対象の初回の分配の後に、待っていた契機が段階1を終える。
    await runCron();

    expect(await creditsOf(direct.id)).toEqual([`USER:${personA}>USER:${personC}=5`]);
    expect(await currentTargetsOf(direct.id)).toEqual(
      [
        `DIRECT_EVALUATION ->USER:${personA}=0`,
        `DISTRIBUTION_DEBIT USER:${personA}>USER:${personA}=0`,
        `DISTRIBUTION_CREDIT USER:${personA}>USER:${personC}=0`,
      ].toSorted(),
    );
    expect(await triggerStateOf(triggerId)).toMatchObject({ completed_at: expect.any(Number) });

    await runCron();

    // 段階1の後の分配は、訂正後の重み（C10）で配る。
    expect(await creditsOf(waiting.id)).toEqual([`USER:${personP}>USER:${personC}=10`]);
  });

  it("位置が前の契機の段階1が残る間は、位置が後の契機は段階1の訂正を始めず、前の契機の後に訂正する", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const laterId = await insertEvaluationCriterion({ updatedByUserId: userId });
    await insertAdminMember(laterId, userId);
    const [personA, personB] = [await insertUser(), await insertUser()];
    const base = Date.now() - 60_000;
    // 位置が後の契機の訂正の対象は、前の契機が待つ初回の分配より位置が前にあり、掃き出しで待たずに訂正できる。
    await registerEvaluation({
      criterionId: laterId,
      evaluationMonth: M2,
      userId: personB,
      amount: "20",
      createdAt: base,
    });
    await registerEvaluation({
      criterionId: targetId,
      evaluationMonth: M2,
      userId: personA,
      amount: "10",
      createdAt: base + 1,
      distributes: false,
    });
    const { response: earlier } = await previewAndCommit(browser, targetId, [
      substitutionItem(sourceId),
    ]);
    expect((await earlier.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");

    const { response: later } = await previewAndCommit(browser, laterId, [
      substitutionItem(sourceId),
    ]);

    expect((await later.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    const laterTriggerId = await triggerIdOf((await versionsOf(laterId))[0]!.id as string);
    expect(await advanceTriggerWithin(laterTriggerId, 100)).toBe("INCOMPLETE");
    expect(await correctionRowsOf(laterTriggerId)).toEqual([]);

    await runCron();

    expect(await correctionRowsOf(laterTriggerId)).toEqual([
      `DIRECT_EVALUATION USER:${personB}=-20`,
    ]);
    expect(await triggerStateOf(laterTriggerId)).toMatchObject({
      completed_at: expect.any(Number),
    });
  });
});

/**
 * 訂正の分割確定と再開を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
describe("訂正の契機の段階1（分割と再開）", () => {
  it("1,000根を超える組の訂正は回に分け、途中の失敗・予算の不足・同時の再開の後も、根ごとに1行だけ訂正する", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const otherId = await insertEvaluationCriterion({ updatedByUserId: userId });
    const personA = await insertUser();
    const base = Date.now() - 60_000;
    const evaluation = await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personA,
      amount: "1",
      createdAt: base,
    });
    await insertUnclaimedCredits(sourceId, evaluation.id, 1_000);
    await commitUntilCompleted(browser, targetId, [substitutionItem(sourceId, M2, "1")]);
    const group = await groupOriginOf(targetId, evaluation.id);
    // 組より位置が前の初回の分配が残る間は、段階1を始めずに待つ。
    const blocking = await registerEvaluation({
      criterionId: otherId,
      evaluationMonth: M2,
      userId: await insertUser(),
      amount: "1",
      createdAt: base + 1,
      distributes: false,
    });
    const { response, send } = await previewAndCommit(browser, targetId, [
      { ...substitutionItem(sourceId, M2, "2"), expectedVersion: 1 },
    ]);
    expect((await response.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    const triggerId = await triggerIdOf((await versionsOf(targetId))[1]!.id as string);
    await finishPendingFollowUps([blocking.id]);

    // 最初の回（受取先キーの順の1,000根）を確定した後の回で失敗する。
    await expect(
      advanceTriggerWithin(triggerId, 40, failingAfterCorrections(triggerId, 1_000)),
    ).rejects.toThrow("Injected D1 failure.");

    expect(await correctionRowsOf(triggerId)).toHaveLength(1_000);
    expect(await triggerStateOf(triggerId)).toMatchObject({ sweep_origin_ledger_entry_id: null });

    // 元取引を読んだ後の計算と確定の分が残っていなければ、何も確定しない。
    expect(await advanceTriggerWithin(triggerId, 6)).toBe("INCOMPLETE");
    expect(await correctionRowsOf(triggerId)).toHaveLength(1_000);

    // 同時の再開は、片方が残りの1根を確定し、もう片方は重複で止まる。
    const outcomes = await Promise.all([
      advanceTriggerWithin(triggerId, 40),
      advanceTriggerWithin(triggerId, 40),
    ]);

    expect(outcomes).toContain("COMPLETED");
    expect(await correctionRowsOf(triggerId)).toHaveLength(1_001);
    const roots = await currentTargetsOf(group);
    expect(roots).toHaveLength(1_001);
    expect(roots.filter((root) => !root.endsWith("=2"))).toEqual([]);
    expect(await triggerStateOf(triggerId)).toMatchObject({
      sweep_origin_ledger_entry_id: group,
      completed_at: expect.any(Number),
    });
    expect(await accountOf(personA, targetId)).toEqual({ balance: "2", evaluation_total: "2" });
    const resent = await send();
    expect((await resent.json<{ data: CommitData }>()).data.completion).toBe("COMPLETED");
  });

  it("本人の根が多い組の森も、根の本人の設定を1回で読み、1回の実行の予算の中で計算し直して訂正する", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const personC = await insertUser();
    await insertPointAccount({
      userId: personC,
      evaluationCriterionId: targetId,
      balance: "10",
      evaluationTotal: "10",
    });
    const base = Date.now() - 60_000;
    const people: string[] = [];
    for (let count = 0; count < 30; count += 1) people.push(await insertUser());
    const evaluation = await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: people[0]!,
      amount: "4",
      createdAt: base,
    });
    for (const person of people.slice(1)) {
      await insertSourceCredit({
        criterionId: sourceId,
        evaluationMonth: M2,
        originLedgerEntryId: evaluation.id,
        recipientKey: `USER:${person}`,
        amount: "4",
      });
    }
    // 組の根の30人は、代用元の評価の後に始める設定で、受け取った付与先のポイントの半分を付与先の重みで配る。
    for (const person of people) {
      await registerSetting(userId, person, [targetId], { effectiveAt: base + 1 });
    }
    await commitUntilCompleted(browser, targetId, [substitutionItem(sourceId)]);
    const group = await groupOriginOf(targetId, evaluation.id);

    await commitUntilCompleted(browser, targetId, [
      { ...substitutionItem(sourceId, M2, "1"), expectedVersion: 1 },
    ]);

    const roots = (await currentTargetsOf(group)).filter((target) =>
      target.startsWith("SUBSTITUTION_EVALUATION"),
    );
    expect(roots).toHaveLength(30);
    expect(roots.filter((root) => !root.endsWith("=4"))).toEqual([]);
    const [, version] = await versionsOf(targetId);
    expect(await triggerStateOf(await triggerIdOf(version!.id as string))).toMatchObject({
      sweep_origin_ledger_entry_id: group,
      completed_at: expect.any(Number),
    });
  });

  it("初回の分配の途中で位置が前の元取引が訂正されても、その分配の再開は訂正の前の重みで続き、その後に訂正される", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const [laterId, otherId] = [
      await insertEvaluationCriterion({ updatedByUserId: userId }),
      await insertEvaluationCriterion({ updatedByUserId: userId }),
    ];
    const [personA, personP, personQ, personR] = [
      await insertUser(),
      await insertUser(),
      await insertUser(),
      await insertUser(),
    ];
    await insertPointAccount({
      userId: personQ,
      evaluationCriterionId: targetId,
      balance: "30",
      evaluationTotal: "30",
    });
    await insertPointAccount({
      userId: personR,
      evaluationCriterionId: otherId,
      balance: "10",
      evaluationTotal: "10",
    });
    // Pさんは付与先の重みで、Qさんは別の軸の重み（R10）で、受け取った額の半分を配る。
    await registerSetting(userId, personP, [targetId]);
    await registerSetting(userId, personQ, [otherId]);
    await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personA,
      amount: "20",
      createdAt: Date.now() - 60_000,
    });
    await commitUntilCompleted(browser, targetId, [substitutionItem(sourceId)]);
    const later = await registerEvaluation({
      criterionId: laterId,
      evaluationMonth: M2,
      userId: personP,
      amount: "24",
      distributes: false,
    });
    // 深さ0の分配（重みA10・Q30で3と9）だけを確定し、Qさんの再分配の前で予算が尽きる。
    expect(await advanceDistributionWithin(later.id, 7)).toBe("INCOMPLETE");
    expect(await creditsOf(later.id)).toEqual(
      [`USER:${personP}>USER:${personA}=3`, `USER:${personP}>USER:${personQ}=9`].toSorted(),
    );
    const { response, send } = await previewAndCommit(browser, targetId, [
      { ...substitutionItem(sourceId, M2, "0.3"), expectedVersion: 1 },
    ]);
    expect((await response.json<{ data: CommitData }>()).data.completion).toBe("INCOMPLETE");
    expect(await accountOf(personA, targetId)).toEqual({ balance: "6", evaluation_total: "6" });

    // 契機の位置は分配の元取引より後のため、再開は訂正を重みに数えず、確定済みの行と食い違わない。
    expect(await advanceDistributionWithin(later.id)).toBe("COMPLETED");

    expect(logEntries).toEqual([]);
    expect(await creditsOf(later.id)).toEqual(
      [
        `USER:${personP}>USER:${personA}=3`,
        `USER:${personP}>USER:${personQ}=9`,
        `USER:${personQ}>USER:${personR}=4`,
      ].toSorted(),
    );
    for (let attempt = 0; attempt < 5; attempt += 1) {
      if ((await (await send()).json<{ data: CommitData }>()).data.completion === "COMPLETED") {
        break;
      }
    }
    // 訂正後の重み（A6・Q30）で2と10に分け、Qさんの再分配も10の半分の5に直す。
    expect(await currentTargetsOf(later.id)).toEqual(
      [
        `DIRECT_EVALUATION ->USER:${personP}=24`,
        `DISTRIBUTION_DEBIT USER:${personP}>USER:${personP}=-12`,
        `DISTRIBUTION_CREDIT USER:${personP}>USER:${personA}=2`,
        `DISTRIBUTION_CREDIT USER:${personP}>USER:${personQ}=10`,
        `DISTRIBUTION_DEBIT USER:${personQ}>USER:${personQ}=-5`,
        `DISTRIBUTION_CREDIT USER:${personQ}>USER:${personR}=5`,
      ].toSorted(),
    );
    expect(logEntries).toEqual([]);
  });
});

/**
 * 同じ評価の材料と設定なら、途中で月別設定を変えて計算し直した場合と、最初から最終の設定だった場合の最終額が一致することを確かめる。
 * 本人は受取先キーの順に役割を割り当て、両方の筋書きで処理の順をそろえる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
describe("訂正の契機の段階1（最終額の一致）", () => {
  it.each([
    ["1.5", "0.5"],
    ["0.5", "-0.3"],
  ])(
    "直接評価から係数%sの代用評価へ切り替えて係数%sへ直した結果は、最初から最終の設定にした結果と一致する",
    async (firstCoefficient, finalCoefficient) => {
      const recalculated = await runScenario("RECALCULATED", firstCoefficient, finalCoefficient);
      const finalFirst = await runScenario("FINAL_FIRST", firstCoefficient, finalCoefficient);

      expect(recalculated).toEqual(finalFirst);
      // 筋書きが分配と代用評価を通っていることを、どちらにも0でない額があることで確かめる。
      expect(
        Object.values(recalculated).filter((amounts) => amounts !== "0/0").length,
      ).toBeGreaterThan(5);
    },
  );
});

// --------------------------------------------------

/**
 * 最終額の一致を確かめる筋書きを1つ動かし、役割と軸ごとの`残高/累計評価額`を返す。
 * `RECALCULATED`は、付与先の直接評価と代用元の評価を登録してから係数`firstCoefficient`の代用評価へ切り替え、後の軸の評価を登録してから係数`finalCoefficient`へ直す。
 * `FINAL_FIRST`は、先に係数`finalCoefficient`の代用評価にしてから代用元の評価を登録し、同じ設定で計算し直して組を作ってから、後の軸の評価を登録する。
 * Aさんは受け取った額の半分を付与先の重みで配り、Pさんは後の軸で受け取った額の半分を付与先の重みで配る。
 */
async function runScenario(
  variant: "RECALCULATED" | "FINAL_FIRST",
  firstCoefficient: string,
  finalCoefficient: string,
): Promise<Record<string, string>> {
  const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
  const laterId = await insertEvaluationCriterion({ updatedByUserId: userId });
  const users: string[] = [];
  for (let count = 0; count < 5; count += 1) users.push(await insertUser());
  const [personA, personB, personC, personD, personP] = users.toSorted() as [
    string,
    string,
    string,
    string,
    string,
  ];
  await insertPointAccount({
    userId: personC,
    evaluationCriterionId: targetId,
    balance: "10",
    evaluationTotal: "10",
  });
  await insertPointAccount({
    userId: personD,
    evaluationCriterionId: targetId,
    balance: "30",
    evaluationTotal: "30",
  });
  await registerSetting(userId, personA, [targetId]);
  await registerSetting(userId, personP, [targetId]);
  const registerSources = async (createdAt?: number) => {
    await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personA,
      amount: "100",
      createdAt,
    });
    await registerEvaluation({
      criterionId: sourceId,
      evaluationMonth: M2,
      userId: personB,
      amount: "20",
      createdAt: createdAt === undefined ? undefined : createdAt + 1,
    });
  };
  const registerLater = () =>
    registerEvaluation({
      criterionId: laterId,
      evaluationMonth: M2,
      userId: personP,
      amount: "24",
    });
  if (variant === "RECALCULATED") {
    const base = Date.now() - 60_000;
    await registerEvaluation({
      criterionId: targetId,
      evaluationMonth: M2,
      userId: personB,
      amount: "40",
      createdAt: base,
    });
    await registerSources(base + 1);
    await commitUntilCompleted(browser, targetId, [
      substitutionItem(sourceId, M2, firstCoefficient),
    ]);
    await registerLater();
    await commitUntilCompleted(browser, targetId, [
      { ...substitutionItem(sourceId, M2, finalCoefficient), expectedVersion: 1 },
    ]);
  } else {
    await commitUntilCompleted(browser, targetId, [
      substitutionItem(sourceId, M2, finalCoefficient),
    ]);
    await registerSources(await nextPositionAt());
    await commitUntilCompleted(browser, targetId, [
      { ...substitutionItem(sourceId, M2, finalCoefficient), expectedVersion: 1 },
    ]);
    await registerLater();
  }
  const amounts: Record<string, string> = {};
  for (const [role, person] of Object.entries({
    A: personA,
    B: personB,
    C: personC,
    D: personD,
    P: personP,
  })) {
    for (const [axis, criterionId] of Object.entries({ X: sourceId, Y: targetId, Z: laterId })) {
      const account = (await accountOf(person, criterionId)) as {
        balance: string;
        evaluation_total: string;
      } | null;
      amounts[`${role}${axis}`] = `${account?.balance ?? "0"}/${account?.evaluation_total ?? "0"}`;
    }
  }
  return amounts;
}

/**
 * D1を包み、契機の訂正の行が指定の件数以上になった後のbatchを失敗させるD1を返す。
 * 訂正の1回目を確定した後の、次の回の確定を失敗させるために使う。
 */
function failingAfterCorrections(triggerId: string, count: number): D1Database {
  const db = env.DB;
  return {
    prepare: (query) => db.prepare(query),
    batch: async (statements) => {
      const committed = await db
        .prepare("SELECT count(*) AS count FROM point_ledger_entry WHERE correction_trigger_id = ?")
        .bind(triggerId)
        .first<number>("count");
      if (committed! >= count) throw new Error("Injected D1 failure.");
      return db.batch(statements);
    },
    exec: (query) => db.exec(query),
    withSession: () => db.withSession(),
    dump: () => db.dump(),
  };
}

/**
 * 付与先の軸の、元評価から作った代用評価の組の元取引（最初の根）のIDをD1から読む。
 */
async function groupOriginOf(targetId: string, sourceLedgerEntryId: string): Promise<string> {
  const [origin] = await groupOriginsOf(targetId, sourceLedgerEntryId);
  return origin!;
}

/**
 * 付与先の軸の、元評価から作った代用評価の組の元取引のIDを、全部D1から読む。
 */
async function groupOriginsOf(targetId: string, sourceLedgerEntryId: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT DISTINCT origin_ledger_entry_id FROM point_ledger_entry
    WHERE evaluation_criterion_id = ? AND substitution_source_ledger_entry_id = ?`,
  )
    .bind(targetId, sourceLedgerEntryId)
    .all<{ origin_ledger_entry_id: string }>();
  return results.map(({ origin_ledger_entry_id }) => origin_ledger_entry_id);
}

/**
 * 組の最初の根の対象の行の額を、確定の順にD1から読む。
 */
async function rootAmountsOf(groupOriginLedgerEntryId: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT delta_amount FROM point_ledger_entry WHERE target_ledger_entry_id = ? ORDER BY created_at, id`,
  )
    .bind(groupOriginLedgerEntryId)
    .all<{ delta_amount: string }>();
  return results.map(({ delta_amount }) => delta_amount);
}

/**
 * 保存した閉包の軸のIDを、閉包の順に返す。
 */
function closureAxesOf(closure: string | null): string[] {
  return (JSON.parse(closure!) as { evaluationCriterionId: string }[]).map(
    ({ evaluationCriterionId }) => evaluationCriterionId,
  );
}
