import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

import { recipientKeyOf } from "../../domain/distribution/recipient-key";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import {
  insertAdminMember,
  insertEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { signInAsNewUser } from "../../test/support/oauth-login";
import { insertLedgerEntry } from "../../test/support/point-ledger";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser } from "../../test/support/user-rows";

const M1 = "2026-08";
const M2 = "2026-09";
const PENDING_URL = "https://github.com/pending";
const PENDING_KEY = recipientKeyOf({ type: "URL", profileUrls: [PENDING_URL] });

/**
 * 試算の応答の`data`。
 */
interface PreviewData {
  months: {
    evaluationMonth: string;
    current: Record<string, unknown> | null;
    proposed: Record<string, unknown>;
    summary: Record<string, unknown>;
  }[];
  changes: Record<string, unknown>[];
  validationHash: string;
}

/**
 * 確定の応答の`data`。
 */
interface CommitData {
  settings: Record<string, unknown>[];
  completion: "COMPLETED" | "INCOMPLETE";
  lastCompletedMonth: string | null;
}

/**
 * 付与先の評価軸・代用元の評価軸と、付与先を管理するログインした本人を用意する。
 * 代用元は公開で、操作者は管理しない。
 */
async function setUp() {
  const { browser, userId } = await signInAsNewUser();
  const targetId = await insertEvaluationCriterion({ updatedByUserId: userId, name: "付与先" });
  await insertAdminMember(targetId, userId);
  const sourceId = await insertEvaluationCriterion({ updatedByUserId: userId, name: "代用元" });
  return { browser, userId, targetId, sourceId };
}

/**
 * 本人が受け取った直接評価の初回行を入れ、そのIDを返す。
 */
function insertReceivedEvaluation(
  criterionId: string,
  evaluationMonth: string,
  userId: string,
  amount: string,
  createdAt = Date.now() - 1_000,
): Promise<string> {
  return insertLedgerEntry({
    evaluationCriterionId: criterionId,
    evaluationMonth,
    deltaAmount: amount,
    recipientKey: `USER:${userId}`,
    userId,
    receivedAt: createdAt,
    createdAt,
  });
}

/**
 * 月別設定の行と1つのバージョンを、標準の処理を通さずに入れ、バージョンのIDを返す。
 */
async function insertSetting(
  criterionId: string,
  evaluationMonth: string,
  actorId: string,
  value: { mode: "DIRECT" } | { mode: "SUBSTITUTION"; sourceId: string; coefficient: string },
): Promise<string> {
  const versionId = createPrefixedId("mesver");
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO monthly_evaluation_setting (target_evaluation_criterion_id, evaluation_month, version, created_at, updated_at)
      VALUES (?, ?, 1, 0, 0)`,
    ).bind(criterionId, evaluationMonth),
    env.DB.prepare(
      `INSERT INTO monthly_evaluation_setting_version
        (id, target_evaluation_criterion_id, evaluation_month, evaluation_mode, source_evaluation_criterion_id,
         coefficient, actor_user_id, request_id, idempotency_key, effective_at, confirmation_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'req_test', ?, 1, '')`,
    ).bind(
      versionId,
      criterionId,
      evaluationMonth,
      value.mode,
      value.mode === "SUBSTITUTION" ? value.sourceId : null,
      value.mode === "SUBSTITUTION" ? value.coefficient : null,
      actorId,
      crypto.randomUUID(),
    ),
  ]);
  return versionId;
}

/**
 * バージョンを契機とする未完了の訂正の契機を入れる。
 */
async function insertOpenTrigger(versionId: string): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO correction_trigger (id, kind, monthly_evaluation_setting_version_id, reference_at, created_at)
    VALUES (?, 'MONTHLY_EVALUATION_SETTING', ?, 1, 1)`,
  )
    .bind(createPrefixedId("ctrg"), versionId)
    .run();
}

/**
 * 試算を送る。
 */
function preview(browser: TestBrowser, targetId: string, body: unknown): Promise<Response> {
  return sendJson(
    browser,
    "QUERY",
    `/api/v1/evaluation-criteria/${targetId}/monthly-evaluation-settings/preview`,
    body,
  );
}

/**
 * 試算の応答の`data`を返す。
 */
async function previewData(browser: TestBrowser, targetId: string, body: unknown) {
  const response = await preview(browser, targetId, body);
  expect(response.status).toBe(200);
  return response.json<{ data: PreviewData; meta: Record<string, unknown> }>();
}

/**
 * 確定を、指定した`Idempotency-Key`で送る。
 */
function commit(
  browser: TestBrowser,
  targetId: string,
  body: unknown,
  idempotencyKey: string,
): Promise<Response> {
  return sendJson(
    browser,
    "PATCH",
    `/api/v1/evaluation-criteria/${targetId}/monthly-evaluation-settings`,
    body,
    { "idempotency-key": idempotencyKey },
  );
}

/**
 * 試算してから、その`validationHash`で確定し、応答と再送の関数を返す。
 */
async function previewAndCommit(browser: TestBrowser, targetId: string, items: unknown[]) {
  const { data } = await previewData(browser, targetId, { items });
  const idempotencyKey = crypto.randomUUID();
  const send = () =>
    commit(browser, targetId, { items, validationHash: data.validationHash }, idempotencyKey);
  return { response: await send(), send, idempotencyKey, preview: data };
}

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
 * 付与先の月別設定のバージョンと契機を、適用開始時刻の順にD1から読む。
 */
async function versionsOf(criterionId: string) {
  const { results } = await env.DB.prepare(
    `SELECT v.evaluation_month, v.evaluation_mode, v.source_evaluation_criterion_id, v.coefficient,
      v.effective_at, v.confirmation_hash, s.version, t.reference_at AS trigger_reference_at
    FROM monthly_evaluation_setting_version AS v
    JOIN monthly_evaluation_setting AS s
      ON s.target_evaluation_criterion_id = v.target_evaluation_criterion_id AND s.evaluation_month = v.evaluation_month
    LEFT JOIN correction_trigger AS t ON t.monthly_evaluation_setting_version_id = v.id
    WHERE v.target_evaluation_criterion_id = ?
    ORDER BY v.effective_at`,
  )
    .bind(criterionId)
    .all<Record<string, unknown>>();
  return results;
}

/**
 * 操作者の確定の、冪等性の結果の行をD1から読む。
 */
function storedResultOf(userId: string, idempotencyKey: string) {
  return env.DB.prepare(
    `SELECT id, follow_up_pending, input_pending, expires_at FROM idempotency_result
    WHERE user_id = ? AND operation = 'MONTHLY_EVALUATION_SETTING_COMMIT' AND idempotency_key = ?`,
  )
    .bind(userId, idempotencyKey)
    .first<{
      id: string;
      follow_up_pending: number;
      input_pending: number;
      expires_at: number | null;
    }>();
}

/**
 * 契機を進める処理の代わりに、結果の未完了の契機を完了にし、結果の続きを残りなしにする。
 */
async function finishTriggersOf(resultId: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE correction_trigger SET completed_at = 1 WHERE idempotency_result_id = ?",
    ).bind(resultId),
    env.DB.prepare("UPDATE idempotency_result SET follow_up_pending = 0 WHERE id = ?").bind(
      resultId,
    ),
  ]);
}

/**
 * 代用評価の1か月の入力を作る。
 */
function substitutionItem(sourceId: string, evaluationMonth = M2, coefficient = "0.5") {
  return {
    evaluationMonth,
    evaluationMode: "SUBSTITUTION",
    sourceEvaluationCriterionId: sourceId,
    coefficient,
    expectedVersion: null,
  };
}

/**
 * 直接評価の1か月の入力を作る。
 */
function directItem(evaluationMonth = M1, expectedVersion: number | null = null) {
  return { evaluationMonth, evaluationMode: "DIRECT", expectedVersion };
}

/**
 * 月別設定の試算を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidmonthly-evaluation-settingspreview
 */
describe("QUERY /api/v1/evaluation-criteria/{id}/monthly-evaluation-settings/preview", () => {
  it("代用元の元評価と分配の受取を、元評価・受取先ごとに係数を掛けて試算し、根の増減を返す", async () => {
    const { browser, targetId, sourceId } = await setUp();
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
    const { browser, targetId, sourceId } = await setUp();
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

  it("非公開で管理できない今の代用元は隠し、送り直しは受け付ける", async () => {
    const { browser, userId, targetId } = await setUp();
    const hiddenId = await insertEvaluationCriterion({ updatedByUserId: userId, isPublic: false });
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
  });

  it("入力の誤り・選べない代用元・循環を、月の項目のパスで422とする", async () => {
    const { browser, userId, targetId, sourceId } = await setUp();
    const hiddenId = await insertEvaluationCriterion({ updatedByUserId: userId, isPublic: false });
    // 代用元の同じ月が付与先を代用元にしているため、付与先から代用元への辺で循環する。
    await insertSetting(sourceId, M1, userId, {
      mode: "SUBSTITUTION",
      sourceId: targetId,
      coefficient: "1",
    });

    const invalidInput = await preview(browser, targetId, {
      items: [
        { ...directItem(M1), coefficient: "1" },
        {
          evaluationMonth: M2,
          evaluationMode: "SUBSTITUTION",
          coefficient: "1",
          expectedVersion: null,
        },
      ],
    });
    const duplicated = await preview(browser, targetId, {
      items: [directItem(M1), directItem(M1)],
    });
    const invalidSources = await preview(browser, targetId, {
      items: [
        substitutionItem(sourceId, M1),
        substitutionItem(hiddenId, M2),
        substitutionItem(targetId, "2026-10"),
        substitutionItem("criterion_missing", "2026-11"),
      ],
    });
    const tooMany = await preview(browser, targetId, {
      items: Array.from({ length: 13 }, (_, month) =>
        directItem(`2025-${String(month + 1).padStart(2, "0")}`),
      ),
    });

    expect(await problemOf(invalidInput)).toMatchObject({
      status: 422,
      errors: expect.arrayContaining([
        expect.objectContaining({ field: "items.0.coefficient" }),
        { field: "items.1.sourceEvaluationCriterionId", code: "REQUIRED" },
      ]),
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

  it("付与先を管理できない操作者は、非公開の軸なら404、公開の軸なら403とする", async () => {
    const { userId, sourceId } = await setUp();
    const { browser } = await signInAsNewUser();
    const privateId = await insertEvaluationCriterion({ updatedByUserId: userId, isPublic: false });
    const body = { items: [directItem()] };

    expect((await problemOf(await preview(browser, privateId, body))).status).toBe(404);
    expect((await problemOf(await preview(browser, sourceId, body))).status).toBe(403);
  });

  it("競合・進行中・代用元の未確定を、該当する月を付けて409とする", async () => {
    const { browser, userId, targetId, sourceId } = await setUp();
    const otherId = await insertEvaluationCriterion({ updatedByUserId: userId });
    await insertSetting(targetId, M1, userId, { mode: "DIRECT" });
    const sourceVersion = await insertSetting(sourceId, M2, userId, {
      mode: "SUBSTITUTION",
      sourceId: otherId,
      coefficient: "1",
    });

    const conflict = await preview(browser, targetId, {
      items: [directItem(M1, null), substitutionItem(sourceId)],
    });
    await insertOpenTrigger(sourceVersion);
    const notConfirmed = await preview(browser, targetId, {
      items: [directItem(M1, 1), substitutionItem(sourceId)],
    });
    // 付与先を代用元にする別の軸の同じ月に未完了の契機があれば、付与先の月は進行中とする。
    const dependentVersion = await insertSetting(otherId, M1, userId, {
      mode: "SUBSTITUTION",
      sourceId: targetId,
      coefficient: "1",
    });
    await insertOpenTrigger(dependentVersion);
    const inProgress = await preview(browser, targetId, {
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
 * 契機を進める処理は次の段階で足すため、ここでは契機を作り、残りの月を待たせるところまでを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1evaluation-criteriaevaluationcriterionidmonthly-evaluation-settings
 */
describe("PATCH /api/v1/evaluation-criteria/{id}/monthly-evaluation-settings", () => {
  it("直接評価の新しい月は、契機を作らずに確定して201・COMPLETEDを返す", async () => {
    const { browser, userId, targetId } = await setUp();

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
    const { browser, userId, targetId } = await setUp();
    await insertSetting(targetId, M1, userId, { mode: "DIRECT" });

    const { response } = await previewAndCommit(browser, targetId, [directItem(M1, 1)]);

    expect(response.status).toBe(200);
    expect((await response.json<{ data: CommitData }>()).data).toMatchObject({
      settings: [expect.objectContaining({ version: 2 })],
      completion: "COMPLETED",
    });
    expect((await versionsOf(targetId)).map(({ version }) => version)).toEqual([2, 2]);
  });

  it("契機を作る月の後の月は、契機が終わるまで確定せず、再送で確定済みの月の検査を省いて続ける", async () => {
    const { browser, userId, targetId, sourceId } = await setUp();
    await insertReceivedEvaluation(sourceId, M1, await insertUser(), "10");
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
    const stored = (await storedResultOf(userId, idempotencyKey))!;
    expect(stored).toMatchObject({ follow_up_pending: 1, input_pending: 1, expires_at: null });

    // 契機が未完了の間の再送は、次の月を確定しない。
    const waiting = await send();
    expect(waiting.status).toBe(201);
    expect((await waiting.json<{ data: CommitData }>()).data.settings).toHaveLength(1);

    // 確定済みの1か月目は`expectedVersion`が今の値と違っても検査せず、残りの月だけを確定する。
    await finishTriggersOf(stored.id);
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
    const { browser, userId, targetId, sourceId } = await setUp();
    const items = [substitutionItem(sourceId, M1), directItem(M2)];
    const { send, idempotencyKey } = await previewAndCommit(browser, targetId, items);
    await finishTriggersOf((await storedResultOf(userId, idempotencyKey))!.id);
    await insertReceivedEvaluation(targetId, M2, await insertUser(), "5");

    const response = await send();

    expect(await problemOf(response)).toMatchObject({
      status: 409,
      code: "CONFIRMATION_CHANGED",
      lastCompletedMonth: M1,
    });
    expect(await versionsOf(targetId)).toHaveLength(1);
  });

  it("試算と違う検証値は、何も確定せずに409 CONFIRMATION_CHANGEDとする", async () => {
    const { browser, targetId } = await setUp();

    const response = await commit(
      browser,
      targetId,
      { items: [directItem(M1)], validationHash: "0".repeat(64) },
      crypto.randomUUID(),
    );

    expect(await problemOf(response)).toMatchObject({ status: 409, code: "CONFIRMATION_CHANGED" });
    expect(await versionsOf(targetId)).toEqual([]);
  });

  it("結果の期限が切れた後に同じキーで送ると、409 IDEMPOTENCY_KEY_REUSEDとする", async () => {
    const { browser, userId, targetId } = await setUp();
    const { idempotencyKey, preview: confirmed } = await previewAndCommit(browser, targetId, [
      directItem(M1),
    ]);
    await env.DB.prepare("DELETE FROM idempotency_result WHERE id = ?")
      .bind((await storedResultOf(userId, idempotencyKey))!.id)
      .run();

    const response = await commit(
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

  it("試算の後に付与先を代用元にする月の契機が始まったら、確定を409 MONTHLY_EVALUATION_IN_PROGRESSとする", async () => {
    const { browser, userId, targetId, sourceId } = await setUp();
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

    const response = await commit(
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
 * 評価軸のプロフィールの月別評価方式を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 */
describe("QUERY /api/v1/evaluation-criteria/{id} の月別評価方式", () => {
  it("新しい月から返し、代用評価だけが係数と代用元を持ち、非公開の代用元は隠す", async () => {
    const { browser, userId, targetId, sourceId } = await setUp();
    const hiddenId = await insertEvaluationCriterion({ updatedByUserId: userId, isPublic: false });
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
