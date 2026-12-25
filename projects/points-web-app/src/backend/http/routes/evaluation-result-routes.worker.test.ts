import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { createPrefixedId } from "../../domain/ids/prefixed-id";
import {
  insertAdminMember,
  insertEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import {
  insertCorrectionTrigger,
  insertLedgerEntry,
  type LedgerEntryRow,
} from "../../test/support/point-ledger";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser, removeAllAppAdmins } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

const BASE_TIME = Date.UTC(2026, 10, 1);

const URL_RECIPIENT_KEY = 'URL:["https://example.com/alice"]';

/**
 * 評価結果一覧を、指定した本文のQUERYで取得する。
 */
function queryEvaluations(browser: TestBrowser, criterionId: string, body: object = {}) {
  return sendJson(browser, "QUERY", `/api/v1/evaluation-criteria/${criterionId}/evaluations`, body);
}

/**
 * 評価結果一覧の1ページの本文。
 */
interface EvaluationPage {
  data: Record<string, unknown>[];
  meta: { page: number; pageSize: number; hasPrevious: boolean; hasNext: boolean };
}

/**
 * 評価結果一覧を取得し、200の本文を返す。
 */
async function evaluationsOf(browser: TestBrowser, criterionId: string, body: object = {}) {
  const response = await queryEvaluations(browser, criterionId, body);
  expect(response.status).toBe(200);
  return response.json<EvaluationPage>();
}

/**
 * 評価結果一覧の1ページの、初回履歴IDの並びを返す。
 */
async function idsOf(browser: TestBrowser, criterionId: string, body: object = {}) {
  const { data } = await evaluationsOf(browser, criterionId, body);
  return data.map((item) => item.firstLedgerEntryId);
}

/**
 * ログインした本人を管理者とする、非公開の評価軸を入れる。
 */
async function signInAsCriterionAdmin() {
  const admin = await signInAsNewUser();
  const criterionId = await insertEvaluationCriterion({
    isPublic: false,
    updatedByUserId: admin.userId,
  });
  await insertAdminMember(criterionId, admin.userId);
  return { ...admin, criterionId };
}

/**
 * URLの宛先への、照合で見つからず未受領の直接評価の初回行を入れ、そのIDを返す。
 */
function insertDirectEvaluation(
  evaluationCriterionId: string,
  { createdAt = BASE_TIME, ...fields }: Omit<LedgerEntryRow, "evaluationCriterionId"> = {},
) {
  return insertLedgerEntry({
    evaluationCriterionId,
    createdAt,
    evaluationMonth: "2026-11",
    recipientKey: URL_RECIPIENT_KEY,
    recipientType: "URL",
    recipientProfileUrls: ["https://example.com/alice"],
    resolutionResult: "NO_MATCH",
    resolvedAt: createdAt,
    requestId: "req_direct",
    ...fields,
  });
}

/**
 * 増減対象の初回行の、訂正差額の行を入れる。
 * 訂正の行ごとに、確定日時を基準時刻とする訂正の契機も入れる。
 */
async function insertCorrection(
  evaluationCriterionId: string,
  {
    target,
    previous,
    createdAt = Date.now(),
    ...fields
  }: Omit<LedgerEntryRow, "evaluationCriterionId"> & {
    target: string;
    previous: string;
  },
) {
  return insertLedgerEntry({
    evaluationCriterionId,
    isCorrection: true,
    correctionTriggerId: await insertCorrectionTrigger({
      evaluationCriterionId,
      referenceAt: createdAt,
    }),
    evaluationMonth: "2026-11",
    createdAt,
    originLedgerEntryId: target,
    targetLedgerEntryId: target,
    previousLedgerEntryId: previous,
    ...fields,
  });
}

/**
 * 代用評価の月別設定のバージョンを、標準の処理を通さずにD1へ入れ、そのIDを返す。
 * 代用元の評価軸も入れる。
 */
async function insertSubstitutionVersion({
  targetCriterionId,
  actorUserId,
  requestId,
  evaluationMonth = "2026-11",
  effectiveAt = BASE_TIME,
}: {
  targetCriterionId: string;
  actorUserId: string;
  requestId: string;
  evaluationMonth?: string;
  effectiveAt?: number;
}): Promise<string> {
  const sourceCriterionId = await insertEvaluationCriterion({ updatedByUserId: actorUserId });
  const id = createPrefixedId("mesver");
  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO monthly_evaluation_setting (target_evaluation_criterion_id, evaluation_month, created_at, updated_at)
      VALUES (?, ?, 0, 0)`,
    ).bind(targetCriterionId, evaluationMonth),
    env.DB.prepare(
      `INSERT INTO monthly_evaluation_setting_version (id, target_evaluation_criterion_id, evaluation_month, evaluation_mode, source_evaluation_criterion_id, coefficient, actor_user_id, request_id, idempotency_key, effective_at, confirmation_hash)
      VALUES (?, ?, ?, 'SUBSTITUTION', ?, '1', ?, ?, ?, ?, '')`,
    ).bind(
      id,
      targetCriterionId,
      evaluationMonth,
      sourceCriterionId,
      actorUserId,
      requestId,
      `key-${id}`,
      effectiveAt,
    ),
  ]);
  return id;
}

/**
 * 代用評価の初回行を入れ、そのIDを返す。
 * 操作者と通信IDは、行ではなく月別設定のバージョンに持つ。
 */
function insertSubstitutionEvaluation(
  evaluationCriterionId: string,
  versionId: string,
  { createdAt = BASE_TIME, ...fields }: Omit<LedgerEntryRow, "evaluationCriterionId"> = {},
) {
  return insertLedgerEntry({
    evaluationCriterionId,
    entryType: "SUBSTITUTION_EVALUATION",
    createdAt,
    evaluationMonth: "2026-11",
    monthlyEvaluationSettingVersionId: versionId,
    ...fields,
  });
}

/**
 * 評価結果一覧の、並び順・項目・ページ分け・絞り込み・権限・入力の検証を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidevaluations
 */
describe("評価結果一覧", () => {
  it("直接評価と代用評価の初回行を登録日時の新しい順に返し、現在額に訂正の行を含める", async () => {
    const { browser, userId, criterionId } = await signInAsCriterionAdmin();
    const recipientUserId = await insertUser();
    const direct = await insertDirectEvaluation(criterionId, {
      deltaAmount: "10",
      evaluationAt: "2026-11-02",
      memo: "手伝いへのお礼",
      actorUserId: userId,
      requestId: "req_direct",
      idempotencyKey: "direct-key",
      inputRowNumber: 1,
    });
    const first = await insertCorrection(criterionId, {
      target: direct,
      previous: direct,
      createdAt: BASE_TIME + 10,
      deltaAmount: "5.5",
      recipientKey: URL_RECIPIENT_KEY,
    });
    await insertCorrection(criterionId, {
      target: direct,
      previous: first,
      createdAt: BASE_TIME + 20,
      deltaAmount: "-3",
      recipientKey: URL_RECIPIENT_KEY,
    });
    const received = await insertDirectEvaluation(criterionId, {
      createdAt: BASE_TIME + 1,
      deltaAmount: "-2",
      recipientKey: `USER:${recipientUserId}`,
      recipientType: "ACCOUNTS_USER",
      recipientProfileUrls: undefined,
      recipientAccountsOrigin: "https://accounts.example.com",
      recipientAccountsUserId: "accounts-user-1",
      resolutionResult: "MATCHED",
      resolvedAccountsOrigin: "https://accounts.example.com",
      resolvedAccountsUserId: "accounts-user-1",
      userId: recipientUserId,
      receivedAt: BASE_TIME + 1,
      actorUserId: userId,
      requestId: "req_received",
    });
    const versionId = await insertSubstitutionVersion({
      targetCriterionId: criterionId,
      actorUserId: userId,
      requestId: "req_substitution",
    });
    const substitutionToUser = await insertSubstitutionEvaluation(criterionId, versionId, {
      createdAt: BASE_TIME + 2,
      deltaAmount: "4",
      recipientKey: `USER:${recipientUserId}`,
      userId: recipientUserId,
      receivedAt: BASE_TIME + 2,
    });
    // 同じ確定日時の行は、IDの新しい順に並べる。
    const substitutionToUrl = await insertSubstitutionEvaluation(criterionId, versionId, {
      createdAt: BASE_TIME + 2,
      deltaAmount: "1",
      isCorrection: true,
      correctionTriggerId: await insertCorrectionTrigger({
        evaluationCriterionId: criterionId,
        referenceAt: BASE_TIME + 2,
      }),
      recipientKey: URL_RECIPIENT_KEY,
      recipientType: "URL",
      recipientProfileUrls: ["https://example.com/alice"],
    });
    // 分配の行と、ほかの評価軸の評価は一覧に含めない。
    await insertLedgerEntry({
      evaluationCriterionId: criterionId,
      entryType: "DISTRIBUTION_CREDIT",
      createdAt: BASE_TIME + 3,
      evaluationMonth: "2026-11",
      deltaAmount: "1",
      parentLedgerEntryId: received,
      userId: recipientUserId,
      recipientKey: `USER:${recipientUserId}`,
      receivedAt: BASE_TIME + 3,
    });
    const otherCriterionId = await insertEvaluationCriterion({ updatedByUserId: userId });
    await insertDirectEvaluation(otherCriterionId, { createdAt: BASE_TIME + 4 });

    const { data, meta } = await evaluationsOf(browser, criterionId);

    expect(meta).toEqual({
      requestId: expect.any(String),
      page: 1,
      pageSize: 20,
      hasPrevious: false,
      hasNext: false,
    });
    expect(data).toEqual([
      {
        firstLedgerEntryId: substitutionToUrl,
        kind: "SUBSTITUTION_EVALUATION",
        evaluationMonth: "2026-11",
        evaluationAt: null,
        initialAmount: "1",
        currentAmount: "1",
        recipient: { type: "URL", profileUrls: ["https://example.com/alice"] },
        recipientResolution: null,
        recipientUserId: null,
        receiptStatus: "UNCLAIMED",
        receivedAt: null,
        memo: null,
        actorUserId: userId,
        requestId: "req_substitution",
        createdAt: new Date(BASE_TIME + 2).toISOString(),
      },
      {
        firstLedgerEntryId: substitutionToUser,
        kind: "SUBSTITUTION_EVALUATION",
        evaluationMonth: "2026-11",
        evaluationAt: null,
        initialAmount: "4",
        currentAmount: "4",
        recipient: null,
        recipientResolution: null,
        recipientUserId,
        receiptStatus: "RECEIVED",
        receivedAt: new Date(BASE_TIME + 2).toISOString(),
        memo: null,
        actorUserId: userId,
        requestId: "req_substitution",
        createdAt: new Date(BASE_TIME + 2).toISOString(),
      },
      {
        firstLedgerEntryId: received,
        kind: "DIRECT_EVALUATION",
        evaluationMonth: "2026-11",
        evaluationAt: null,
        initialAmount: "-2",
        currentAmount: "-2",
        recipient: {
          type: "ACCOUNTS_USER",
          accountsOrigin: "https://accounts.example.com",
          accountsUserId: "accounts-user-1",
        },
        recipientResolution: {
          result: "MATCHED",
          accountsOrigin: "https://accounts.example.com",
          accountsUserId: "accounts-user-1",
        },
        recipientUserId,
        receiptStatus: "RECEIVED",
        receivedAt: new Date(BASE_TIME + 1).toISOString(),
        memo: null,
        actorUserId: userId,
        requestId: "req_received",
        createdAt: new Date(BASE_TIME + 1).toISOString(),
      },
      {
        firstLedgerEntryId: direct,
        kind: "DIRECT_EVALUATION",
        evaluationMonth: "2026-11",
        evaluationAt: "2026-11-02",
        initialAmount: "10",
        currentAmount: "12.5",
        recipient: { type: "URL", profileUrls: ["https://example.com/alice"] },
        recipientResolution: { result: "NO_MATCH", accountsOrigin: null, accountsUserId: null },
        recipientUserId: null,
        receiptStatus: "UNCLAIMED",
        receivedAt: null,
        memo: "手伝いへのお礼",
        actorUserId: userId,
        requestId: "req_direct",
        createdAt: new Date(BASE_TIME).toISOString(),
      },
    ]);
    expect(substitutionToUrl > substitutionToUser).toBe(true);
  });

  it("20件ずつ返し、前後のページの有無を返す", async () => {
    const { browser, criterionId } = await signInAsCriterionAdmin();
    const ids: string[] = [];
    for (let index = 0; index < 21; index += 1) {
      ids.push(await insertDirectEvaluation(criterionId, { createdAt: BASE_TIME + index }));
    }
    const newestFirst = ids.toReversed();

    const firstPage = await evaluationsOf(browser, criterionId);
    const secondPage = await evaluationsOf(browser, criterionId, { page: 2 });
    const thirdPage = await evaluationsOf(browser, criterionId, { page: 3 });

    expect(firstPage.data.map((item) => item.firstLedgerEntryId)).toEqual(newestFirst.slice(0, 20));
    expect(firstPage.meta).toMatchObject({ page: 1, hasPrevious: false, hasNext: true });
    expect(secondPage.data.map((item) => item.firstLedgerEntryId)).toEqual(newestFirst.slice(20));
    expect(secondPage.meta).toMatchObject({ page: 2, hasPrevious: true, hasNext: false });
    expect(thirdPage).toMatchObject({ data: [], meta: { page: 3, hasNext: false } });
  });

  it("評価対象月・初回履歴ID・操作者・初回の通信IDで絞り込み、代用評価は月別設定のバージョンの操作者と通信IDで絞り込む", async () => {
    const { browser, userId, criterionId } = await signInAsCriterionAdmin();
    const otherActorId = await insertUser();
    const october = await insertDirectEvaluation(criterionId, {
      evaluationMonth: "2026-10",
      actorUserId: userId,
      requestId: "req_october",
    });
    const november = await insertDirectEvaluation(criterionId, {
      createdAt: BASE_TIME + 1,
      actorUserId: otherActorId,
      requestId: "req_november",
    });
    const versionId = await insertSubstitutionVersion({
      targetCriterionId: criterionId,
      actorUserId: userId,
      requestId: "req_november",
    });
    const substitution = await insertSubstitutionEvaluation(criterionId, versionId, {
      createdAt: BASE_TIME + 2,
      recipientKey: URL_RECIPIENT_KEY,
      recipientType: "URL",
      recipientProfileUrls: ["https://example.com/alice"],
    });

    expect(await idsOf(browser, criterionId, { evaluationMonth: "2026-10" })).toEqual([october]);
    expect(await idsOf(browser, criterionId, { firstLedgerEntryId: november })).toEqual([november]);
    expect(await idsOf(browser, criterionId, { actorUserId: userId })).toEqual([
      substitution,
      october,
    ]);
    expect(await idsOf(browser, criterionId, { requestId: "req_november" })).toEqual([
      substitution,
      november,
    ]);
    expect(
      await idsOf(browser, criterionId, { evaluationMonth: "2026-11", actorUserId: otherActorId }),
    ).toEqual([november]);
    // 訂正の行のIDは初回履歴IDではないため、一覧に出さない。
    const correction = await insertCorrection(criterionId, {
      target: november,
      previous: november,
      createdAt: BASE_TIME + 3,
      recipientKey: URL_RECIPIENT_KEY,
    });
    expect(await idsOf(browser, criterionId, { firstLedgerEntryId: correction })).toEqual([]);
  });

  it("管理できない利用者には、非公開の軸を404・公開の軸を403とし、appAdminには返す", async () => {
    const owner = await signInAsNewUser();
    const privateCriterionId = await insertEvaluationCriterion({
      isPublic: false,
      updatedByUserId: owner.userId,
    });
    const publicCriterionId = await insertEvaluationCriterion({ updatedByUserId: owner.userId });
    const evaluation = await insertDirectEvaluation(privateCriterionId);
    const { browser } = await signInAsNewUser();
    const appAdmin = await signInAsAppAdmin();

    const privateResponse = await queryEvaluations(browser, privateCriterionId);
    const publicResponse = await queryEvaluations(browser, publicCriterionId);
    const missingResponse = await queryEvaluations(browser, "criterion_missing");

    expect(privateResponse.status).toBe(404);
    expect(await privateResponse.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    expect(publicResponse.status).toBe(403);
    expect(await publicResponse.json()).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(missingResponse.status).toBe(404);
    expect(await idsOf(appAdmin.browser, privateCriterionId)).toEqual([evaluation]);
  });

  it.each([
    { page: 0 },
    { page: 1.5 },
    { evaluationMonth: "2026-13" },
    { evaluationMonth: "2026-1" },
    { firstLedgerEntryId: "" },
    { actorUserId: 1 },
    { requestId: "" },
  ])("入力の誤り%oは422とする", async (body) => {
    const { browser, criterionId } = await signInAsCriterionAdmin();

    const response = await queryEvaluations(browser, criterionId, body);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });
});
