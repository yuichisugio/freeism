import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { insertAutoDistributionSetting } from "../../test/support/auto-distribution";
import {
  insertAdminMember,
  insertEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { pointResultsOf } from "../../test/support/notifications";
import { signInAsNewUser } from "../../test/support/oauth-login";
import { insertLedgerEntry } from "../../test/support/point-ledger";
import {
  closeOpenCorrectionTriggers,
  type CommitData,
  directItem,
  finishPendingFollowUps,
  insertOpenTrigger,
  insertPendingFollowUp,
  insertReceivedEvaluation,
  insertSetting,
  M1,
  M2,
  PENDING_KEY,
  PENDING_URL,
  previewAndCommit,
  previewData,
  sendCommit,
  sendPreview,
  setUpTargetAndSource,
  storedResultOf,
  substitutionItem,
  versionsOf,
} from "../../test/support/monthly-evaluation-settings";
import { insertPointPackage } from "../../test/support/point-packages";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser } from "../../test/support/user-rows";

beforeEach(closeOpenCorrectionTriggers);

/**
 * Problem Detailsの主な項目を返す。
 */
async function problemOf(response: Response) {
  const body = await response.json<{
    code: string;
    errors?: { field?: string; code: string }[];
    evaluationMonths?: string[];
    lastCompletedMonth?: string;
  }>();
  return {
    status: response.status,
    code: body.code,
    errors: body.errors?.map(({ field, code }) => ({ field, code })),
    evaluationMonths: body.evaluationMonths,
    lastCompletedMonth: body.lastCompletedMonth,
  };
}

/**
 * 月別設定の試算を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidmonthly-evaluation-settingspreview
 */
describe("QUERY /api/v1/evaluation-criteria/{id}/monthly-evaluation-settings/preview", () => {
  it("代用元の元評価と分配の受取を、元評価・受取先ごとに係数を掛けて試算し、根の増減を返す", async () => {
    const { browser, targetId, sourceId } = await setUpTargetAndSource();
    const personA = await insertUser();
    const personB = await insertUser();
    const evaluationA = await insertReceivedEvaluation(sourceId, M2, personA, "100");
    // AさんからBさんへの分配の受取は、受取額をBさんの計算元にし、Aさんが配った額は差し引かない。
    await insertLedgerEntry({
      evaluationCriterionId: sourceId,
      entryType: "DISTRIBUTION_DEBIT",
      evaluationMonth: M2,
      deltaAmount: "-40",
      originLedgerEntryId: evaluationA,
      parentLedgerEntryId: evaluationA,
      recipientKey: `USER:${personA}`,
      userId: personA,
    });
    await insertLedgerEntry({
      evaluationCriterionId: sourceId,
      entryType: "DISTRIBUTION_CREDIT",
      evaluationMonth: M2,
      deltaAmount: "40",
      originLedgerEntryId: evaluationA,
      parentLedgerEntryId: evaluationA,
      recipientKey: `USER:${personB}`,
      userId: personB,
    });
    await insertLedgerEntry({
      evaluationCriterionId: sourceId,
      evaluationMonth: M2,
      deltaAmount: "30",
      recipientKey: PENDING_KEY,
      recipientType: "URL",
      recipientProfileUrls: [PENDING_URL],
    });
    // 付与先のAさんへの直接評価は、代用評価へ切り替えると0になる。
    await insertReceivedEvaluation(targetId, M2, personA, "7");
    // 別の月の元評価は使わない。
    await insertReceivedEvaluation(sourceId, M1, personA, "1000");

    const { data, meta } = await previewData(browser, targetId, {
      items: [substitutionItem(sourceId)],
    });

    expect(data.months).toEqual([
      {
        evaluationMonth: M2,
        current: null,
        proposed: {
          evaluationMode: "SUBSTITUTION",
          sourceEvaluationCriterion: {
            hidden: false,
            evaluationCriterionId: sourceId,
            name: "代用元",
          },
          coefficient: "0.5",
        },
        summary: { recipientCount: 3, unclaimedCount: 1, positiveTotal: "78", negativeTotal: "0" },
      },
    ]);
    expect(data.changes).toEqual(
      expect.arrayContaining([
        {
          evaluationMonth: M2,
          recipientUserId: personA,
          recipient: null,
          currentAmount: "7",
          newAmount: "50",
          deltaAmount: "43",
          receiptStatus: "RECEIVED",
        },
        expect.objectContaining({ recipientUserId: personB, newAmount: "20" }),
        {
          evaluationMonth: M2,
          recipientUserId: null,
          recipient: { type: "URL", profileUrls: [PENDING_URL] },
          currentAmount: "0",
          newAmount: "15",
          deltaAmount: "15",
          receiptStatus: "UNCLAIMED",
        },
      ]),
    );
    expect(meta).toMatchObject({ page: 1, pageSize: 20, hasNext: false });
    expect(data.validationHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("全部の月の増減を20件ずつに分け、月の項目と検証値はページによらず同じにする", async () => {
    const { browser, targetId, sourceId } = await setUpTargetAndSource();
    for (let count = 0; count < 21; count += 1) {
      await insertReceivedEvaluation(sourceId, M2, await insertUser(), "2");
    }
    const body = { items: [directItem(M1), substitutionItem(sourceId)] };

    const first = await previewData(browser, targetId, body);
    const second = await previewData(browser, targetId, { ...body, page: 2 });

    expect(first.data.changes).toHaveLength(20);
    expect(second.data.changes).toHaveLength(1);
    expect(first.meta).toMatchObject({ hasNext: true });
    expect(second.data.months).toEqual(first.data.months);
    expect(second.data.validationHash).toBe(first.data.validationHash);
    expect(first.data.months.map(({ evaluationMonth }) => evaluationMonth)).toEqual([M1, M2]);
  });

  it("非公開の今の代用元は、操作者が管理できても隠し、送り直しは受け付ける", async () => {
    const { browser, userId, targetId } = await setUpTargetAndSource();
    const hiddenId = await insertEvaluationCriterion({ updatedByUserId: userId, isPublic: false });
    await insertAdminMember(hiddenId, userId);
    await insertSetting(targetId, M2, userId, {
      mode: "SUBSTITUTION",
      sourceId: hiddenId,
      coefficient: "1",
    });

    const { data } = await previewData(browser, targetId, {
      items: [{ ...substitutionItem(hiddenId, M2, "1"), expectedVersion: 1 }],
    });

    expect(data.months[0]!.current).toEqual({
      evaluationMode: "SUBSTITUTION",
      sourceEvaluationCriterion: { hidden: true },
      coefficient: "1",
      version: 1,
    });
    expect(data.months[0]!.proposed).toMatchObject({ sourceEvaluationCriterion: { hidden: true } });
  });

  it("入力の誤り・選べない代用元・循環を、月の項目のパスで422とする", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const hiddenId = await insertEvaluationCriterion({ updatedByUserId: userId, isPublic: false });
    // 代用元の同じ月が付与先を代用元にしているため、付与先から代用元への辺で循環する。
    await insertSetting(sourceId, M1, userId, {
      mode: "SUBSTITUTION",
      sourceId: targetId,
      coefficient: "1",
    });

    const invalidInput = await sendPreview(browser, targetId, {
      items: [{ ...directItem(M1), coefficient: "1" }],
    });
    const duplicated = await sendPreview(browser, targetId, {
      items: [directItem(M1), directItem(M1)],
    });
    const invalidSources = await sendPreview(browser, targetId, {
      items: [
        substitutionItem(sourceId, M1),
        substitutionItem(hiddenId, M2),
        substitutionItem(targetId, "2026-10"),
        substitutionItem("criterion_missing", "2026-11"),
      ],
    });
    const tooMany = await sendPreview(browser, targetId, {
      items: Array.from({ length: 13 }, (_, month) =>
        directItem(`2025-${String(month + 1).padStart(2, "0")}`),
      ),
    });

    expect(await problemOf(invalidInput)).toMatchObject({
      status: 422,
      errors: [expect.objectContaining({ field: "items.0.coefficient" })],
    });
    expect(await problemOf(duplicated)).toMatchObject({
      status: 422,
      errors: [{ field: "items.1", code: "EVALUATION_MONTH_DUPLICATED" }],
    });
    expect(await problemOf(invalidSources)).toMatchObject({
      status: 422,
      errors: [
        { field: "items.0.sourceEvaluationCriterionId", code: "SUBSTITUTION_CYCLE" },
        { field: "items.1.sourceEvaluationCriterionId", code: "SUBSTITUTION_SOURCE_NOT_ALLOWED" },
        { field: "items.2.sourceEvaluationCriterionId", code: "SUBSTITUTION_CYCLE" },
        { field: "items.3.sourceEvaluationCriterionId", code: "SUBSTITUTION_SOURCE_NOT_ALLOWED" },
      ],
    });
    expect((await problemOf(tooMany)).status).toBe(422);
  });

  it("代用元を省略した代用評価は、今の設定が代用評価でなければ、月の項目のパスで422 SUBSTITUTION_SOURCE_REQUIRED とする", async () => {
    const { browser, userId, targetId } = await setUpTargetAndSource();
    await insertSetting(targetId, M1, userId, { mode: "DIRECT" });
    const omitted = (evaluationMonth: string, expectedVersion: number | null) => ({
      evaluationMonth,
      evaluationMode: "SUBSTITUTION",
      coefficient: "1",
      expectedVersion,
    });

    const response = await sendPreview(browser, targetId, {
      items: [omitted(M1, 1), omitted(M2, null)],
    });

    expect(await problemOf(response)).toMatchObject({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [
        { field: "items.0.sourceEvaluationCriterionId", code: "SUBSTITUTION_SOURCE_REQUIRED" },
        { field: "items.1.sourceEvaluationCriterionId", code: "SUBSTITUTION_SOURCE_REQUIRED" },
      ],
    });
  });

  it("付与先を管理できない操作者は、非公開の軸なら404、公開の軸なら403とする", async () => {
    const { userId, sourceId } = await setUpTargetAndSource();
    const { browser } = await signInAsNewUser();
    const privateId = await insertEvaluationCriterion({ updatedByUserId: userId, isPublic: false });
    const body = { items: [directItem()] };

    expect((await problemOf(await sendPreview(browser, privateId, body))).status).toBe(404);
    expect((await problemOf(await sendPreview(browser, sourceId, body))).status).toBe(403);
  });

  it("競合・進行中・代用元の未確定を、該当する月を付けて409とする", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const otherId = await insertEvaluationCriterion({ updatedByUserId: userId });
    await insertSetting(targetId, M1, userId, { mode: "DIRECT" });
    const sourceVersion = await insertSetting(sourceId, M2, userId, {
      mode: "SUBSTITUTION",
      sourceId: otherId,
      coefficient: "1",
    });

    const conflict = await sendPreview(browser, targetId, {
      items: [directItem(M1, null), substitutionItem(sourceId)],
    });
    await insertOpenTrigger(sourceVersion);
    const notConfirmed = await sendPreview(browser, targetId, {
      items: [directItem(M1, 1), substitutionItem(sourceId)],
    });
    // 付与先を代用元にする別の軸の同じ月に未完了の契機があれば、付与先の月は進行中とする。
    const dependentVersion = await insertSetting(otherId, M1, userId, {
      mode: "SUBSTITUTION",
      sourceId: targetId,
      coefficient: "1",
    });
    await insertOpenTrigger(dependentVersion);
    const inProgress = await sendPreview(browser, targetId, {
      items: [directItem(M1, 1), substitutionItem(sourceId)],
    });

    expect(await problemOf(conflict)).toMatchObject({
      status: 409,
      code: "VERSION_CONFLICT",
      evaluationMonths: [M1],
    });
    expect(await problemOf(notConfirmed)).toMatchObject({
      status: 409,
      code: "SUBSTITUTION_SOURCE_NOT_CONFIRMED",
      evaluationMonths: [M2],
    });
    expect(await problemOf(inProgress)).toMatchObject({
      status: 409,
      code: "MONTHLY_EVALUATION_IN_PROGRESS",
      evaluationMonths: [M1],
    });
  });
});

/**
 * 月別設定の確定を確かめる。
 * 契機が作る代用評価の組と、その分配は`advance-correction-trigger.worker.test.ts`で確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1evaluation-criteriaevaluationcriterionidmonthly-evaluation-settings
 */
describe("PATCH /api/v1/evaluation-criteria/{id}/monthly-evaluation-settings", () => {
  it("直接評価の新しい月は、契機を作らずに確定して201・COMPLETEDを返す", async () => {
    const { browser, userId, targetId } = await setUpTargetAndSource();

    const {
      response,
      idempotencyKey,
      preview: confirmed,
    } = await previewAndCommit(browser, targetId, [directItem(M1)]);

    expect(response.status).toBe(201);
    expect((await response.json<{ data: CommitData }>()).data).toEqual({
      settings: [
        {
          evaluationCriterionId: targetId,
          evaluationMonth: M1,
          evaluationMode: "DIRECT",
          sourceEvaluationCriterionId: null,
          coefficient: null,
          version: 1,
        },
      ],
      completion: "COMPLETED",
      lastCompletedMonth: M1,
    });
    const [version] = await versionsOf(targetId);
    expect(version).toMatchObject({
      evaluation_month: M1,
      evaluation_mode: "DIRECT",
      version: 1,
      trigger_reference_at: null,
    });
    expect(version!.confirmation_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(version!.confirmation_hash).not.toBe(confirmed.validationHash);
    expect(await storedResultOf(userId, idempotencyKey)).toMatchObject({
      follow_up_pending: 0,
      input_pending: 0,
    });
  });

  it("設定を変えない直接評価の再計算は、versionを進めて200を返す", async () => {
    const { browser, userId, targetId } = await setUpTargetAndSource();
    await insertSetting(targetId, M1, userId, { mode: "DIRECT" });

    const { response } = await previewAndCommit(browser, targetId, [directItem(M1, 1)]);

    expect(response.status).toBe(200);
    expect((await response.json<{ data: CommitData }>()).data).toMatchObject({
      settings: [expect.objectContaining({ version: 2 })],
      completion: "COMPLETED",
    });
    expect((await versionsOf(targetId)).map(({ version }) => version)).toEqual([2, 2]);
  });

  it("契機を作る月の後の月は、契機と組の分配が終わるまで確定せず、再送で確定済みの月の検査を省いて続ける", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const personA = await insertUser();
    await insertReceivedEvaluation(sourceId, M1, personA, "10");
    // Aさんは別の軸の重みで配り、その軸を配る位置が前の元取引の分配が残る間は、組の分配が待つ。
    const otherId = await insertEvaluationCriterion({ updatedByUserId: userId });
    await insertAutoDistributionSetting({
      userId: personA,
      distributionValue: "50",
      targets: [
        {
          pointPackageId: await insertPointPackage(userId, [
            { effectiveAt: 0, components: [{ type: "AXIS", id: otherId, weight: 1 }] },
          ]),
          weight: 1,
        },
      ],
      effectiveAt: 0,
    });
    const blocking = await insertReceivedEvaluation(otherId, M1, await insertUser(), "1");
    await insertPendingFollowUp(userId, [blocking]);
    const items = [substitutionItem(sourceId, M1), directItem(M2)];

    const { response, send, idempotencyKey } = await previewAndCommit(browser, targetId, items);

    expect(response.status).toBe(201);
    expect((await response.json<{ data: CommitData }>()).data).toMatchObject({
      settings: [
        expect.objectContaining({
          evaluationMonth: M1,
          evaluationMode: "SUBSTITUTION",
          coefficient: "0.5",
        }),
      ],
      completion: "INCOMPLETE",
      lastCompletedMonth: null,
    });
    const versions = await versionsOf(targetId);
    expect(versions).toHaveLength(1);
    expect(versions[0]!.trigger_reference_at).toBe(versions[0]!.effective_at);
    // 契機は組を作り終え、組の分配だけが残る。
    expect(versions[0]!.trigger_completed_at).not.toBeNull();
    const stored = (await storedResultOf(userId, idempotencyKey))!;
    expect(stored).toMatchObject({ follow_up_pending: 1, input_pending: 1, expires_at: null });

    // 組の分配が待つ間の再送は、次の月を確定しない。
    const waiting = await send();
    expect(waiting.status).toBe(201);
    expect((await waiting.json<{ data: CommitData }>()).data.settings).toHaveLength(1);

    // 確定済みの1か月目は`expectedVersion`が今の値と違っても検査せず、残りの月だけを確定する。
    await finishPendingFollowUps([blocking]);
    const resumed = await send();

    expect(resumed.status).toBe(201);
    expect((await resumed.json<{ data: CommitData }>()).data).toMatchObject({
      settings: [
        expect.objectContaining({ evaluationMonth: M1 }),
        expect.objectContaining({ evaluationMonth: M2, evaluationMode: "DIRECT", version: 1 }),
      ],
      completion: "COMPLETED",
      lastCompletedMonth: M2,
    });
    expect((await versionsOf(targetId)).map(({ evaluation_month }) => evaluation_month)).toEqual([
      M1,
      M2,
    ]);
    expect(await storedResultOf(userId, idempotencyKey)).toMatchObject({
      follow_up_pending: 0,
      input_pending: 0,
    });
  });

  it("後の月の確認内容が変わったら、確定済みの月を保ってlastCompletedMonth付きの409とする", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const sourceEvaluation = await insertReceivedEvaluation(sourceId, M1, await insertUser(), "10");
    // 元評価の初回の分配が残る間は、1か月目の契機が組を作らずに待つ。
    await insertPendingFollowUp(userId, [sourceEvaluation]);
    const items = [substitutionItem(sourceId, M1), directItem(M2)];
    const { send } = await previewAndCommit(browser, targetId, items);
    await insertReceivedEvaluation(targetId, M2, await insertUser(), "5");
    await finishPendingFollowUps([sourceEvaluation]);

    const response = await send();

    expect(await problemOf(response)).toMatchObject({
      status: 409,
      code: "CONFIRMATION_CHANGED",
      lastCompletedMonth: M1,
    });
    expect(await versionsOf(targetId)).toHaveLength(1);
  });

  it("試算と違う検証値は、何も確定せずに409 CONFIRMATION_CHANGEDとする", async () => {
    const { browser, targetId } = await setUpTargetAndSource();

    const response = await sendCommit(
      browser,
      targetId,
      { items: [directItem(M1)], validationHash: "0".repeat(64) },
      crypto.randomUUID(),
    );

    expect(await problemOf(response)).toMatchObject({ status: 409, code: "CONFIRMATION_CHANGED" });
    expect(await versionsOf(targetId)).toEqual([]);
  });

  it("結果の期限が切れた後に同じキーで送ると、409 IDEMPOTENCY_KEY_REUSEDとする", async () => {
    const { browser, userId, targetId } = await setUpTargetAndSource();
    const { idempotencyKey, preview: confirmed } = await previewAndCommit(browser, targetId, [
      directItem(M1),
    ]);
    await env.DB.prepare("DELETE FROM idempotency_result WHERE id = ?")
      .bind((await storedResultOf(userId, idempotencyKey))!.id)
      .run();

    const response = await sendCommit(
      browser,
      targetId,
      { items: [directItem(M2)], validationHash: confirmed.validationHash },
      idempotencyKey,
    );

    expect(await problemOf(response)).toMatchObject({
      status: 409,
      code: "IDEMPOTENCY_KEY_REUSED",
    });
  });

  it("代用元を省略した代用評価は、操作者が管理しない非公開の今の代用元のまま計算し直して確定し、代用元のIDを返さない", async () => {
    const { browser, userId, targetId } = await setUpTargetAndSource();
    const hiddenId = await insertEvaluationCriterion({
      updatedByUserId: await insertUser(),
      isPublic: false,
    });
    await insertSetting(targetId, M2, userId, {
      mode: "SUBSTITUTION",
      sourceId: hiddenId,
      coefficient: "1",
    });
    const personA = await insertUser();
    await insertReceivedEvaluation(hiddenId, M2, personA, "10");
    const item = {
      evaluationMonth: M2,
      evaluationMode: "SUBSTITUTION",
      coefficient: "0.5",
      expectedVersion: 1,
    };

    const { response, preview } = await previewAndCommit(browser, targetId, [item]);

    expect(preview.months[0]!.proposed).toEqual({
      evaluationMode: "SUBSTITUTION",
      sourceEvaluationCriterion: { hidden: true },
      coefficient: "0.5",
    });
    expect(preview.changes).toEqual([
      expect.objectContaining({ recipientUserId: personA, newAmount: "5" }),
    ]);
    expect(response.status).toBe(200);
    expect((await response.json<{ data: CommitData }>()).data.settings).toEqual([
      {
        evaluationCriterionId: targetId,
        evaluationMonth: M2,
        evaluationMode: "SUBSTITUTION",
        sourceEvaluationCriterionId: null,
        coefficient: "0.5",
        version: 2,
      },
    ]);
    expect((await versionsOf(targetId)).at(-1)).toMatchObject({
      source_evaluation_criterion_id: hiddenId,
      coefficient: "0.5",
    });
  });

  it("試算の後に付与先を代用元にする月の契機が始まったら、確定を409 MONTHLY_EVALUATION_IN_PROGRESSとする", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const items = [substitutionItem(sourceId, M1)];
    const { data } = await previewData(browser, targetId, { items });
    const dependentId = await insertEvaluationCriterion({ updatedByUserId: userId });
    await insertOpenTrigger(
      await insertSetting(dependentId, M1, userId, {
        mode: "SUBSTITUTION",
        sourceId: targetId,
        coefficient: "1",
      }),
    );

    const response = await sendCommit(
      browser,
      targetId,
      { items, validationHash: data.validationHash },
      crypto.randomUUID(),
    );

    expect(await problemOf(response)).toMatchObject({
      status: 409,
      code: "MONTHLY_EVALUATION_IN_PROGRESS",
      evaluationMonths: [M1],
    });
    expect(await versionsOf(targetId)).toEqual([]);
  });
});

/**
 * 月別設定の確定で作った代用評価と、既存の代用評価の訂正を、別々に通知することを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 */
describe("月別設定の結果の通知", () => {
  /**
   * 月別設定を確定し、完了するまで（最大5回）同じキーで送り直す。
   */
  async function commitUntilCompleted(browser: TestBrowser, targetId: string, items: unknown[]) {
    const { response, send } = await previewAndCommit(browser, targetId, items);
    let data = (await response.json<{ data: CommitData }>()).data;
    for (let attempt = 0; attempt < 5 && data.completion === "INCOMPLETE"; attempt += 1) {
      data = (await (await send()).json<{ data: CommitData }>()).data;
    }
    expect(data.completion).toBe("COMPLETED");
  }

  it("新しい代用評価は代用評価として、係数の変更による再計算は訂正として通知する", async () => {
    const { browser, targetId, sourceId } = await setUpTargetAndSource();
    const personA = await insertUser();
    await insertReceivedEvaluation(sourceId, M1, personA, "10");

    await commitUntilCompleted(browser, targetId, [substitutionItem(sourceId, M1, "0.5")]);
    expect(await pointResultsOf(personA)).toEqual([
      { operation: "SUBSTITUTION", amounts: { [targetId]: "5" } },
    ]);

    await commitUntilCompleted(browser, targetId, [
      { ...substitutionItem(sourceId, M1, "1"), expectedVersion: 1 },
    ]);
    expect(await pointResultsOf(personA)).toEqual([
      { operation: "SUBSTITUTION", amounts: { [targetId]: "5" } },
      { operation: "CORRECTION", amounts: { [targetId]: "5" } },
    ]);
  });

  it("複数の月を1回で変えた再計算は、月の差を合わせた1件の訂正として通知する", async () => {
    const { browser, targetId, sourceId } = await setUpTargetAndSource();
    const personA = await insertUser();
    await insertReceivedEvaluation(sourceId, M1, personA, "10");
    await insertReceivedEvaluation(sourceId, M2, personA, "20");
    await commitUntilCompleted(browser, targetId, [
      substitutionItem(sourceId, M1, "0.5"),
      substitutionItem(sourceId, M2, "0.5"),
    ]);

    await commitUntilCompleted(browser, targetId, [
      { ...substitutionItem(sourceId, M1, "1"), expectedVersion: 1 },
      { ...substitutionItem(sourceId, M2, "1"), expectedVersion: 1 },
    ]);

    expect(await pointResultsOf(personA)).toEqual([
      { operation: "SUBSTITUTION", amounts: { [targetId]: "15" } },
      { operation: "CORRECTION", amounts: { [targetId]: "15" } },
    ]);
  });
});

/**
 * 評価軸のプロフィールの月別評価方式を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 */
describe("QUERY /api/v1/evaluation-criteria/{id} の月別評価方式", () => {
  it("新しい月から返し、代用評価だけが係数と代用元を持ち、非公開の代用元は閲覧者が管理できても隠す", async () => {
    const { browser, userId, targetId, sourceId } = await setUpTargetAndSource();
    const hiddenId = await insertEvaluationCriterion({ updatedByUserId: userId, isPublic: false });
    await insertAdminMember(hiddenId, userId);
    await insertSetting(targetId, M1, userId, { mode: "DIRECT" });
    await insertSetting(targetId, M2, userId, {
      mode: "SUBSTITUTION",
      sourceId,
      coefficient: "-0.3",
    });
    await insertSetting(targetId, "2026-10", userId, {
      mode: "SUBSTITUTION",
      sourceId: hiddenId,
      coefficient: "1",
    });
    const path = `/api/v1/evaluation-criteria/${targetId}`;

    const all = await sendJson(browser, "QUERY", path, {});
    const filtered = await sendJson(browser, "QUERY", path, { evaluationMonth: M2 });

    const { data } = await all.json<{ data: { monthlyEvaluationSettings: unknown[] } }>();
    expect(data.monthlyEvaluationSettings).toEqual([
      {
        evaluationMonth: "2026-10",
        evaluationMode: "SUBSTITUTION",
        version: 1,
        coefficient: "1",
        source: { hidden: true },
      },
      {
        evaluationMonth: M2,
        evaluationMode: "SUBSTITUTION",
        version: 1,
        coefficient: "-0.3",
        source: { hidden: false, evaluationCriterionId: sourceId, name: "代用元" },
      },
      { evaluationMonth: M1, evaluationMode: "DIRECT", version: 1 },
    ]);
    const filteredBody = await filtered.json<{ data: { monthlyEvaluationSettings: unknown[] } }>();
    expect(filteredBody.data.monthlyEvaluationSettings).toHaveLength(1);
  });
});
