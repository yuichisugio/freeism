import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { D1_CALL_LIMIT_PER_WORKER_INVOCATION } from "../../domain/distribution/distribution-limits";
import { CountingD1Database } from "../../infrastructure/db/counting-d1-database";
import { D1TransferRepository } from "../../infrastructure/db/repositories/d1-transfer-repository";
import { insertAutoDistributionSetting } from "../../test/support/auto-distribution";
import { accountOf, creditsOf, registerSetting, runCron } from "../../test/support/corrections";
import {
  changeMinimumUnit,
  insertEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { signInAsClosedUser, signInAsNewUser } from "../../test/support/oauth-login";
import { notificationsOf, pointResultsOf } from "../../test/support/notifications";
import { insertPointAccount } from "../../test/support/point-ledger";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertPublicUser, insertUser, updateUserRow } from "../../test/support/user-rows";

const PREVIEW_PATH = "/api/v1/me/transfers/preview";
const COMMIT_PATH = "/api/v1/me/transfers";

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 譲渡する本人と、譲渡する評価軸（単位1）・受取人。
 */
interface Scenario {
  browser: TestBrowser;
  senderId: string;
  criterionId: string;
  recipientId: string;
}

/**
 * ログインした送信者と、譲渡する評価軸・受取人を用意する。
 * 送信者は、指定した残高と累計評価額10の口座を持つ。
 * 受取人は、指定しなければ非公開のプロフィールの利用中の利用者とする。
 */
async function setUp({
  balance = "10",
  isPublic = true,
  recipientId,
}: { balance?: string | null; isPublic?: boolean; recipientId?: string } = {}): Promise<Scenario> {
  const { browser, userId: senderId } = await signInAsNewUser();
  const criterionId = await insertEvaluationCriterion({
    name: "譲渡する軸",
    updatedByUserId: senderId,
    isPublic,
  });
  if (balance !== null) {
    await insertPointAccount({
      userId: senderId,
      evaluationCriterionId: criterionId,
      balance,
      evaluationTotal: "10",
    });
  }
  return { browser, senderId, criterionId, recipientId: recipientId ?? (await insertUser()) };
}

/**
 * 評価軸・宛先と金額から、譲渡の本文を作る。
 */
function bodyOf(
  { criterionId, recipientId }: Pick<Scenario, "criterionId" | "recipientId">,
  amount = "3",
) {
  return { evaluationCriterionId: criterionId, amount, recipientUserId: recipientId };
}

/**
 * 譲渡の確認を送る。
 */
function preview(browser: TestBrowser, body: unknown): Promise<Response> {
  return sendJson(browser, "QUERY", PREVIEW_PATH, body);
}

/**
 * 譲渡の確定を、指定した`Idempotency-Key`で送る。
 */
function commit(browser: TestBrowser, body: unknown, idempotencyKey: string): Promise<Response> {
  return sendJson(browser, "POST", COMMIT_PATH, body, { "idempotency-key": idempotencyKey });
}

/**
 * 確認の応答の`data`を返す。
 */
async function previewData(browser: TestBrowser, body: unknown) {
  const response = await preview(browser, body);
  expect(response.status).toBe(200);
  return (await response.json<{ data: Record<string, unknown> & { validationHash: string } }>())
    .data;
}

/**
 * 確認してから、その`validationHash`で確定し、応答を返す。
 * `beforeCommit`は、確認と確定の間に実行する。
 */
async function previewAndCommit(
  browser: TestBrowser,
  body: Record<string, unknown>,
  {
    idempotencyKey = crypto.randomUUID(),
    beforeCommit,
  }: { idempotencyKey?: string; beforeCommit?: () => Promise<unknown> } = {},
): Promise<Response> {
  const { validationHash } = await previewData(browser, body);
  await beforeCommit?.();
  return commit(browser, { ...body, validationHash }, idempotencyKey);
}

/**
 * Problem Detailsの状態・`code`・`errors`を返す。
 */
async function problemOf(response: Response) {
  const body = await response.json<{ code: string; errors?: { field?: string; code: string }[] }>();
  return {
    status: response.status,
    code: body.code,
    errors: body.errors?.map(({ field, code }) => ({ field, code })),
  };
}

/**
 * 評価軸の譲渡の行を、引き落とし・加算の順にD1から読む。
 */
async function transferRowsOf(criterionId: string) {
  const { results } = await env.DB.prepare(
    `SELECT id, entry_type, evaluation_criterion_id, delta_amount, affects_evaluation_total,
      evaluation_month, origin_ledger_entry_id, target_ledger_entry_id, parent_ledger_entry_id,
      recipient_key, user_id, received_at, created_at, actor_user_id, request_id, idempotency_key,
      input_row_number
    FROM point_ledger_entry
    WHERE evaluation_criterion_id = ? AND entry_type IN ('TRANSFER_DEBIT', 'TRANSFER_CREDIT')
    ORDER BY created_at, entry_type DESC`,
  )
    .bind(criterionId)
    .all<Record<string, unknown>>();
  return results;
}

/**
 * 元取引の分配の行の、種別・利用者・額・累計評価額への反映・評価対象月をD1から読む。
 */
async function distributionRowsOf(originLedgerEntryId: string) {
  const { results } = await env.DB.prepare(
    `SELECT entry_type, user_id, delta_amount, affects_evaluation_total, evaluation_month
    FROM point_ledger_entry
    WHERE origin_ledger_entry_id = ? AND entry_type LIKE 'DISTRIBUTION_%'
    ORDER BY entry_type`,
  )
    .bind(originLedgerEntryId)
    .all<Record<string, unknown>>();
  return results;
}

/**
 * 送信者の同じキーの譲渡の、保存した結果をD1から読む。
 */
function storedResultOf(userId: string, idempotencyKey: string) {
  return env.DB.prepare(
    `SELECT result_body, follow_up_pending, input_pending, expires_at FROM idempotency_result
    WHERE user_id = ? AND operation = 'TRANSFER_COMMIT' AND idempotency_key = ?`,
  )
    .bind(userId, idempotencyKey)
    .first<{
      result_body: string;
      follow_up_pending: number;
      input_pending: number;
      expires_at: number | null;
    }>();
}

/**
 * 元取引の続きの行の数をD1から読む。
 */
async function followUpCountOf(originLedgerEntryId: string): Promise<number> {
  const count = await env.DB.prepare(
    "SELECT count(*) AS count FROM ledger_follow_up WHERE origin_ledger_entry_id = ?",
  )
    .bind(originLedgerEntryId)
    .first<number>("count");
  return count!;
}

/**
 * 評価軸の譲渡の許可を切り替え、`version`を上げる。
 */
async function setTransferEnabled(criterionId: string, enabled: boolean): Promise<void> {
  await env.DB.prepare(
    "UPDATE evaluation_criterion SET transfer_enabled = ?, version = version + 1 WHERE id = ?",
  )
    .bind(enabled ? 1 : 0, criterionId)
    .run();
}

/**
 * 確定が最初に状態を読んだ直後に、`change`を1回だけ実行する。
 * 読んだ後・batchの前にほかの要求が条件を変えた場合を再現する。
 */
function changeAfterFirstRead(change: () => Promise<unknown>): void {
  vi.spyOn(D1TransferRepository.prototype, "readStateForRows").mockImplementationOnce(
    async function (this: D1TransferRepository, ...args) {
      // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
      const state = await this.readStateForRows(...args);
      await change();
      return state;
    },
  );
}

// --------------------------------------------------

/**
 * 本人の譲渡の確認の入力・宛先・条件・残高の検査を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント譲渡する機能
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント譲渡のapi
 */
describe("譲渡の確認", () => {
  it("宛先・評価軸・譲渡額・送信者の確定後の残高を返し、受取人の自動分配を示さず、何も確定しない", async () => {
    const scenario = await setUp();

    const data = await previewData(scenario.browser, bodyOf(scenario));

    expect(data).toEqual({
      recipient: { userId: scenario.recipientId, name: null },
      evaluationCriterion: {
        evaluationCriterionId: scenario.criterionId,
        name: "譲渡する軸",
        minimumUnit: "1",
      },
      amount: "3",
      balanceAfter: "7",
      validationHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(await transferRowsOf(scenario.criterionId)).toEqual([]);
  });

  it.each([
    [
      "プロフィール全体と基本情報が公開",
      { isProfilePublic: true, isBasicInfoPublic: true },
      "受取人",
    ],
    ["基本情報だけが非公開", { isProfilePublic: true, isBasicInfoPublic: false }, null],
    ["プロフィール全体が非公開", { isProfilePublic: false, isBasicInfoPublic: true }, null],
  ])("宛先の名前は、%sなら %s を返す", async (_, visibility, name) => {
    const recipientId = await insertUser({ name: "受取人", ...visibility });
    const scenario = await setUp({ recipientId });

    const data = await previewData(scenario.browser, bodyOf(scenario));

    expect(data.recipient).toEqual({ userId: recipientId, name });
  });

  it("ログイン停止中の宛先にも、確認から確定まで譲渡できる", async () => {
    const recipientId = await insertPublicUser({ name: "停止中の受取人", banned: true });
    const scenario = await setUp({ recipientId });

    const body = bodyOf(scenario);
    const data = await previewData(scenario.browser, body);
    const response = await commit(
      scenario.browser,
      { ...body, validationHash: data.validationHash },
      crypto.randomUUID(),
    );

    expect(data.recipient).toEqual({ userId: recipientId, name: "停止中の受取人" });
    expect(response.status).toBe(201);
    expect(await accountOf(recipientId, scenario.criterionId)).toEqual({
      balance: "3",
      evaluation_total: "0",
    });
  });

  it.each([
    ["0の金額", { amount: "0" }],
    ["負の金額", { amount: "-1" }],
    ["小数5桁の金額", { amount: "1.00001" }],
    ["宛先の省略", { recipientUserId: undefined }],
  ])("%sは、422 VALIDATION_FAILED を返す", async (_, change) => {
    const scenario = await setUp();

    const response = await preview(scenario.browser, { ...bodyOf(scenario), ...change });

    expect(await problemOf(response)).toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
  });

  it("閲覧できない非公開の軸と存在しない軸は、区別せずに 422 VALIDATION_FAILED を返す", async () => {
    const scenario = await setUp({ isPublic: false, balance: null });

    const privateResponse = await preview(scenario.browser, bodyOf(scenario));
    const missingResponse = await preview(
      scenario.browser,
      bodyOf({ ...scenario, criterionId: "criterion_missing" }),
    );

    for (const response of [privateResponse, missingResponse]) {
      expect(await problemOf(response)).toEqual({
        status: 422,
        code: "VALIDATION_FAILED",
        errors: [{ field: "evaluationCriterionId", code: "EVALUATION_CRITERION_UNAVAILABLE" }],
      });
    }
  });

  it("非公開の軸でも、口座を持つ本人は譲渡できる", async () => {
    const scenario = await setUp({ isPublic: false });

    const data = await previewData(scenario.browser, bodyOf(scenario));

    expect(data).toMatchObject({ evaluationCriterion: { name: "譲渡する軸" }, balanceAfter: "7" });
  });

  it("最小単位の倍数でない額は、422 VALIDATION_FAILED を返す", async () => {
    const scenario = await setUp();

    const response = await preview(scenario.browser, bodyOf(scenario, "2.5"));

    expect(await problemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [{ field: "amount", code: "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT" }],
    });
  });

  it("自己宛ては、422 TRANSFER_RECIPIENT_SELF を返す", async () => {
    const scenario = await setUp();

    const response = await preview(
      scenario.browser,
      bodyOf({ ...scenario, recipientId: scenario.senderId }),
    );

    expect(await problemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [{ field: "recipientUserId", code: "TRANSFER_RECIPIENT_SELF" }],
    });
  });

  it("退会済みと存在しない宛先は、区別せずに 422 TRANSFER_RECIPIENT_UNAVAILABLE を返す", async () => {
    const closedId = await insertPublicUser({ pointsStatus: "CLOSED" });
    const scenario = await setUp({ recipientId: closedId });

    const closedResponse = await preview(scenario.browser, bodyOf(scenario));
    const missingResponse = await preview(
      scenario.browser,
      bodyOf({ ...scenario, recipientId: "user_missing" }),
    );

    for (const response of [closedResponse, missingResponse]) {
      expect(await problemOf(response)).toEqual({
        status: 422,
        code: "VALIDATION_FAILED",
        errors: [{ field: "recipientUserId", code: "TRANSFER_RECIPIENT_UNAVAILABLE" }],
      });
    }
  });

  it("評価軸が譲渡を許可していなければ、409 TRANSFER_DISABLED を返す", async () => {
    const scenario = await setUp();
    await setTransferEnabled(scenario.criterionId, false);

    const response = await preview(scenario.browser, bodyOf(scenario));

    expect(await problemOf(response)).toMatchObject({ status: 409, code: "TRANSFER_DISABLED" });
  });

  it.each([
    ["残高が譲渡額未満", "2"],
    ["残高が負", "-5"],
    ["口座がない", null],
  ])("%sなら、409 INSUFFICIENT_BALANCE を返す", async (_, balance) => {
    const scenario = await setUp({ balance });

    const response = await preview(scenario.browser, bodyOf(scenario));

    expect(await problemOf(response)).toMatchObject({ status: 409, code: "INSUFFICIENT_BALANCE" });
  });

  it("退会済みの本人は、確認・確定とも 403 ACCOUNT_CLOSED を返す", async () => {
    const { browser } = await signInAsClosedUser();
    const body = { evaluationCriterionId: "a", amount: "1", recipientUserId: "b" };

    const previewResponse = await preview(browser, body);
    const commitResponse = await commit(
      browser,
      { ...body, validationHash: "0".repeat(64) },
      crypto.randomUUID(),
    );

    expect(await problemOf(previewResponse)).toMatchObject({ status: 403, code: "ACCOUNT_CLOSED" });
    expect(await problemOf(commitResponse)).toMatchObject({ status: 403, code: "ACCOUNT_CLOSED" });
  });
});

/**
 * 本人の譲渡の確定の行・口座・再送と、受取人の自動分配の続きを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1metransfers
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
describe("譲渡の確定", () => {
  it("引き落とし・加算の2行と両者の口座を確定し、累計評価額を変えず、分配の進み具合を返さない", async () => {
    const scenario = await setUp();
    const { browser, senderId, criterionId, recipientId } = scenario;
    const idempotencyKey = crypto.randomUUID();

    const response = await previewAndCommit(browser, bodyOf(scenario), { idempotencyKey });

    expect(response.status).toBe(201);
    const { data } = await response.json<{ data: Record<string, unknown> }>();
    const [debit, credit] = await transferRowsOf(criterionId);
    expect(data).toEqual({
      firstLedgerEntryId: debit!.id,
      evaluationCriterionId: criterionId,
      amount: "3",
      balanceAfter: "7",
      recipientUserId: recipientId,
      createdAt: new Date(debit!.created_at as number).toISOString(),
    });
    const common = {
      evaluation_criterion_id: criterionId,
      affects_evaluation_total: 0,
      evaluation_month: null,
      origin_ledger_entry_id: debit!.id,
      parent_ledger_entry_id: null,
      received_at: debit!.created_at,
      created_at: debit!.created_at,
      idempotency_key: null,
      input_row_number: null,
    };
    expect(debit).toEqual({
      ...common,
      id: debit!.id,
      entry_type: "TRANSFER_DEBIT",
      delta_amount: "-3",
      target_ledger_entry_id: debit!.id,
      recipient_key: `USER:${senderId}`,
      user_id: senderId,
      actor_user_id: senderId,
      request_id: expect.any(String),
    });
    expect(credit).toEqual({
      ...common,
      id: credit!.id,
      entry_type: "TRANSFER_CREDIT",
      delta_amount: "3",
      target_ledger_entry_id: credit!.id,
      recipient_key: `USER:${recipientId}`,
      user_id: recipientId,
      actor_user_id: null,
      request_id: null,
    });
    expect(await accountOf(senderId, criterionId)).toEqual({
      balance: "7",
      evaluation_total: "10",
    });
    expect(await accountOf(recipientId, criterionId)).toEqual({
      balance: "3",
      evaluation_total: "0",
    });
    // 自動分配のない受取人には続きを登録せず、確定と同じbatchで結果を完了にする。
    const stored = await storedResultOf(senderId, idempotencyKey);
    expect(stored).toMatchObject({ follow_up_pending: 0, input_pending: 0 });
    expect(stored!.expires_at).not.toBeNull();
    expect(JSON.parse(stored!.result_body)).toEqual(data);
    expect(await followUpCountOf(debit!.id as string)).toBe(0);
  });

  it("受取人の自動分配を同じ要求の中で終え、分配は確定したUTCの年月で累計評価額へ反映しない", async () => {
    const scenario = await setUp();
    const { browser, senderId, criterionId, recipientId } = scenario;
    const x = await insertEvaluationCriterion({ updatedByUserId: senderId });
    const c = await insertUser();
    await insertPointAccount({ userId: c, evaluationCriterionId: x, evaluationTotal: "40" });
    await registerSetting(senderId, recipientId, [x], { percent: "50" });

    const response = await previewAndCommit(browser, bodyOf(scenario, "4"));

    expect(response.status).toBe(201);
    const { data } = await response.json<{ data: Record<string, unknown> }>();
    expect(data).not.toHaveProperty("completion");
    const originId = data.firstLedgerEntryId as string;
    const month = new Date(data.createdAt as string).toISOString().slice(0, 7);
    expect(await distributionRowsOf(originId)).toEqual([
      {
        entry_type: "DISTRIBUTION_CREDIT",
        user_id: c,
        delta_amount: "2",
        affects_evaluation_total: 0,
        evaluation_month: month,
      },
      {
        entry_type: "DISTRIBUTION_DEBIT",
        user_id: recipientId,
        delta_amount: "-2",
        affects_evaluation_total: 0,
        evaluation_month: month,
      },
    ]);
    expect(await creditsOf(originId)).toEqual([`USER:${recipientId}>USER:${c}=2`]);
    expect(await accountOf(recipientId, criterionId)).toEqual({
      balance: "2",
      evaluation_total: "0",
    });
    expect(await accountOf(c, criterionId)).toEqual({ balance: "2", evaluation_total: "0" });
    expect(await followUpCountOf(originId)).toBe(0);
  });

  it.each([
    ["設定がない", async () => {}],
    [
      "確定の時刻で最新の設定が無効",
      async (actorId: string, recipientId: string, criterionId: string) => {
        await registerSetting(actorId, recipientId, [criterionId]);
        await insertAutoDistributionSetting({
          userId: recipientId,
          enabled: false,
          distributionValue: "50",
          targets: [],
          effectiveAt: 1,
        });
      },
    ],
    [
      "設定の適用開始が確定の時刻より後",
      (actorId: string, recipientId: string, criterionId: string) =>
        registerSetting(actorId, recipientId, [criterionId], {
          effectiveAt: Date.now() + 86_400_000,
        }),
    ],
  ])(
    "受取人の自動分配の%sなら、続きを登録せずに確定と同じbatchで結果を完了にする",
    async (_, arrange) => {
      const scenario = await setUp();
      const { browser, senderId, recipientId } = scenario;
      const x = await insertEvaluationCriterion({ updatedByUserId: senderId });
      await arrange(senderId, recipientId, x);
      const idempotencyKey = crypto.randomUUID();
      // 譲渡を確定した直後に、要求のD1の呼び出しの予算を使い切ったことにする。
      vi.spyOn(D1TransferRepository.prototype, "commit").mockImplementationOnce(async function (
        this: D1TransferRepository,
        ...args
      ) {
        // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
        const outcome = await this.commit(...args);
        vi.spyOn(CountingD1Database.prototype, "callCount", "get").mockReturnValue(
          D1_CALL_LIMIT_PER_WORKER_INVOCATION,
        );
        return outcome;
      });

      const response = await previewAndCommit(browser, bodyOf(scenario), { idempotencyKey });

      expect(response.status).toBe(201);
      const { data } = await response.json<{ data: Record<string, unknown> }>();
      expect(await followUpCountOf(data.firstLedgerEntryId as string)).toBe(0);
      const stored = await storedResultOf(senderId, idempotencyKey);
      expect(stored).toMatchObject({ follow_up_pending: 0, input_pending: 0 });
      expect(stored!.expires_at).not.toBeNull();
      expect(JSON.parse(stored!.result_body)).toEqual(data);
    },
  );

  it("予算の手前で止めた受取人の分配は、結果を未完了で残し、日次Cronが終えて結果を完了にする", async () => {
    const scenario = await setUp();
    const { browser, senderId, criterionId, recipientId } = scenario;
    const x = await insertEvaluationCriterion({ updatedByUserId: senderId });
    const c = await insertUser();
    await insertPointAccount({ userId: c, evaluationCriterionId: x, evaluationTotal: "40" });
    await registerSetting(senderId, recipientId, [x], { percent: "50" });
    const idempotencyKey = crypto.randomUUID();
    // 譲渡を確定した直後に、要求のD1の呼び出しの予算を使い切ったことにする。
    vi.spyOn(D1TransferRepository.prototype, "commit").mockImplementationOnce(async function (
      this: D1TransferRepository,
      ...args
    ) {
      // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
      const outcome = await this.commit(...args);
      vi.spyOn(CountingD1Database.prototype, "callCount", "get").mockReturnValue(
        D1_CALL_LIMIT_PER_WORKER_INVOCATION,
      );
      return outcome;
    });

    const response = await previewAndCommit(browser, bodyOf(scenario, "4"), { idempotencyKey });

    expect(response.status).toBe(201);
    const { data } = await response.json<{ data: Record<string, unknown> }>();
    expect(data).not.toHaveProperty("completion");
    const originId = data.firstLedgerEntryId as string;
    expect(await distributionRowsOf(originId)).toEqual([]);
    expect(await storedResultOf(senderId, idempotencyKey)).toMatchObject({
      follow_up_pending: 1,
      input_pending: 0,
      expires_at: null,
    });
    vi.restoreAllMocks();

    await runCron();

    expect(await creditsOf(originId)).toEqual([`USER:${recipientId}>USER:${c}=2`]);
    expect(await followUpCountOf(originId)).toBe(0);
    const stored = await storedResultOf(senderId, idempotencyKey);
    expect(stored).toMatchObject({ follow_up_pending: 0, input_pending: 0 });
    expect(stored!.expires_at).not.toBeNull();
    expect(JSON.parse(stored!.result_body)).toEqual(data);
    expect(await accountOf(senderId, criterionId)).toEqual({
      balance: "6",
      evaluation_total: "10",
    });
  });

  it("送信者と受取人の履歴に、譲渡の相手を返す", async () => {
    const { browser: recipientBrowser, userId: recipientId } = await signInAsNewUser();
    const scenario = await setUp({ recipientId });
    const { browser, senderId, criterionId } = scenario;
    await previewAndCommit(browser, bodyOf(scenario));

    const historyOf = async (viewer: TestBrowser, userId: string) => {
      const response = await sendJson(viewer, "QUERY", `/api/v1/users/${userId}/history`, {});
      return (await response.json<{ data: unknown[] }>()).data;
    };

    expect(await historyOf(browser, senderId)).toEqual([
      expect.objectContaining({
        kind: "TRANSFER",
        counterpartyUserId: recipientId,
        changes: [
          expect.objectContaining({ evaluationCriterionId: criterionId, deltaAmount: "-3" }),
        ],
      }),
    ]);
    expect(await historyOf(recipientBrowser, recipientId)).toEqual([
      expect.objectContaining({
        kind: "TRANSFER",
        counterpartyUserId: senderId,
        changes: [
          expect.objectContaining({ evaluationCriterionId: criterionId, deltaAmount: "3" }),
        ],
      }),
    ]);
  });

  it("同じキーの再送は、保存した結果を返して新しい行を作らず、本文が違えば 409 IDEMPOTENCY_KEY_REUSED を返す", async () => {
    const scenario = await setUp();
    const body = bodyOf(scenario);
    const { validationHash } = await previewData(scenario.browser, body);
    const idempotencyKey = crypto.randomUUID();

    const first = await commit(scenario.browser, { ...body, validationHash }, idempotencyKey);
    const resent = await commit(scenario.browser, { ...body, validationHash }, idempotencyKey);
    const changedBody = bodyOf(scenario, "2");
    const changed = await commit(
      scenario.browser,
      {
        ...changedBody,
        validationHash: (await previewData(scenario.browser, changedBody)).validationHash,
      },
      idempotencyKey,
    );

    expect(first.status).toBe(201);
    expect(resent.status).toBe(201);
    expect((await resent.json<{ data: unknown }>()).data).toEqual(
      (await first.json<{ data: unknown }>()).data,
    );
    expect(await transferRowsOf(scenario.criterionId)).toHaveLength(2);
    expect(await problemOf(changed)).toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("同じ残高から計算した2つの譲渡が重なっても、後の確定は読み直して 409 INSUFFICIENT_BALANCE を返し、残高を負にしない", async () => {
    const scenario = await setUp({ balance: "5" });
    const body = bodyOf(scenario);
    const { validationHash } = await previewData(scenario.browser, body);
    let other: Response | undefined;
    changeAfterFirstRead(async () => {
      other = await commit(scenario.browser, { ...body, validationHash }, crypto.randomUUID());
    });

    const response = await commit(
      scenario.browser,
      { ...body, validationHash },
      crypto.randomUUID(),
    );

    expect(other!.status).toBe(201);
    expect(await problemOf(response)).toMatchObject({ status: 409, code: "INSUFFICIENT_BALANCE" });
    expect(await transferRowsOf(scenario.criterionId)).toHaveLength(2);
    expect(await accountOf(scenario.senderId, scenario.criterionId)).toEqual({
      balance: "2",
      evaluation_total: "10",
    });
  });

  it("確認の後に宛先が退会したら、422 TRANSFER_RECIPIENT_UNAVAILABLE を返して確定しない", async () => {
    const scenario = await setUp();

    const response = await previewAndCommit(scenario.browser, bodyOf(scenario), {
      beforeCommit: () => updateUserRow(scenario.recipientId, { pointsStatus: "CLOSED" }),
    });

    expect(await problemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [{ field: "recipientUserId", code: "TRANSFER_RECIPIENT_UNAVAILABLE" }],
    });
    expect(await transferRowsOf(scenario.criterionId)).toEqual([]);
  });

  it("確認の後に宛先の名前が公開されたら、409 CONFIRMATION_CHANGED を返して確定しない", async () => {
    const recipientId = await insertUser({ name: "受取人" });
    const scenario = await setUp({ recipientId });

    const response = await previewAndCommit(scenario.browser, bodyOf(scenario), {
      beforeCommit: () =>
        updateUserRow(recipientId, { isProfilePublic: true, isBasicInfoPublic: true }),
    });

    expect(await problemOf(response)).toMatchObject({ status: 409, code: "CONFIRMATION_CHANGED" });
    expect(await transferRowsOf(scenario.criterionId)).toEqual([]);
  });

  it("確認の後に最小単位が変わっても譲渡額がその倍数なら確定し、倍数でなければ 422 VALIDATION_FAILED を返す", async () => {
    const finer = await setUp();
    const coarser = await setUp();

    const finerResponse = await previewAndCommit(finer.browser, bodyOf(finer), {
      beforeCommit: () => changeMinimumUnit(finer.criterionId, "0.1"),
    });
    const coarserResponse = await previewAndCommit(coarser.browser, bodyOf(coarser), {
      beforeCommit: () => changeMinimumUnit(coarser.criterionId, "2"),
    });

    expect(finerResponse.status).toBe(201);
    expect(await problemOf(coarserResponse)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [{ field: "amount", code: "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT" }],
    });
  });

  it.each([
    [
      "宛先が退会すれば、全件を取り消して読み直し、422 VALIDATION_FAILED",
      ({ recipientId }: Scenario) => updateUserRow(recipientId, { pointsStatus: "CLOSED" }),
      422,
      "VALIDATION_FAILED",
    ],
    [
      "評価軸が譲渡を止めれば、全件を取り消して読み直し、409 TRANSFER_DISABLED",
      ({ criterionId }: Scenario) => setTransferEnabled(criterionId, false),
      409,
      "TRANSFER_DISABLED",
    ],
    [
      "最小単位が譲渡額の倍数でない値に変われば、全件を取り消して読み直し、422 VALIDATION_FAILED",
      ({ criterionId }: Scenario) => changeMinimumUnit(criterionId, "2"),
      422,
      "VALIDATION_FAILED",
    ],
  ])("確定が読んだ後に%sを返す", async (_, change, status, code) => {
    const scenario = await setUp();

    const response = await previewAndCommit(scenario.browser, bodyOf(scenario), {
      beforeCommit: async () => changeAfterFirstRead(() => change(scenario)),
    });

    expect(await problemOf(response)).toMatchObject({ status, code });
    expect(await transferRowsOf(scenario.criterionId)).toEqual([]);
    expect(await accountOf(scenario.senderId, scenario.criterionId)).toEqual({
      balance: "10",
      evaluation_total: "10",
    });
  });

  it("確認と違う validationHash は、409 CONFIRMATION_CHANGED を返す", async () => {
    const scenario = await setUp();

    const response = await commit(
      scenario.browser,
      { ...bodyOf(scenario), validationHash: "0".repeat(64) },
      crypto.randomUUID(),
    );

    expect(await problemOf(response)).toMatchObject({ status: 409, code: "CONFIRMATION_CHANGED" });
  });
});

/**
 * 譲渡の結果を、送り手・受け手・受け手の分配先へ、要求ごとに1件ずつ通知することを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 */
describe("譲渡の結果の通知", () => {
  /**
   * 受取人が受け取った額の50％を、口座を持つ`c`へ分配する譲渡を用意する。
   */
  async function setUpDistribution() {
    const scenario = await setUp();
    const x = await insertEvaluationCriterion({ updatedByUserId: scenario.senderId });
    const c = await insertUser();
    await insertPointAccount({ userId: c, evaluationCriterionId: x, evaluationTotal: "40" });
    await registerSetting(scenario.senderId, scenario.recipientId, [x], { percent: "50" });
    return { ...scenario, c };
  }

  it("送り手・受け手・分配先へ1件ずつ、本人の増減を合算して未読で通知する", async () => {
    const scenario = await setUpDistribution();
    const { browser, senderId, criterionId, recipientId, c } = scenario;

    const response = await previewAndCommit(browser, bodyOf(scenario, "4"));

    expect(response.status).toBe(201);
    const resultOf = (amount: string) => [
      expect.objectContaining({
        notificationType: "POINT_RESULT",
        targets: [{ type: "EVALUATION_CRITERION", id: criterionId, name: "譲渡する軸" }],
        detail: { operation: "TRANSFER", amounts: { [criterionId]: amount } },
        readAt: null,
      }),
    ];
    expect(await notificationsOf(senderId)).toEqual(resultOf("-4"));
    expect(await notificationsOf(recipientId)).toEqual(resultOf("2"));
    expect(await notificationsOf(c)).toEqual(resultOf("2"));
  });

  it("日次Cronで続けた分配は、要求の通知へ額を足し、同じキーの再送では通知を増やさない", async () => {
    const scenario = await setUpDistribution();
    const { browser, criterionId, recipientId, c } = scenario;
    const idempotencyKey = crypto.randomUUID();
    vi.spyOn(D1TransferRepository.prototype, "commit").mockImplementationOnce(async function (
      this: D1TransferRepository,
      ...args
    ) {
      const outcome = await this.commit(...args);
      vi.spyOn(CountingD1Database.prototype, "callCount", "get").mockReturnValue(
        D1_CALL_LIMIT_PER_WORKER_INVOCATION,
      );
      return outcome;
    });
    const body = bodyOf(scenario, "4");
    const { validationHash } = await previewData(browser, body);

    await commit(browser, { ...body, validationHash }, idempotencyKey);
    expect(await pointResultsOf(recipientId)).toEqual([
      { operation: "TRANSFER", amounts: { [criterionId]: "4" } },
    ]);
    expect(await pointResultsOf(c)).toEqual([]);
    vi.restoreAllMocks();
    await runCron();
    await commit(browser, { ...body, validationHash }, idempotencyKey);

    expect(await pointResultsOf(recipientId)).toEqual([
      { operation: "TRANSFER", amounts: { [criterionId]: "2" } },
    ]);
    expect(await pointResultsOf(c)).toEqual([
      { operation: "TRANSFER", amounts: { [criterionId]: "2" } },
    ]);
  });

  it("前提が変わり取り消した確定は、通知も残さない", async () => {
    const scenario = await setUp();

    const response = await previewAndCommit(scenario.browser, bodyOf(scenario), {
      beforeCommit: async () =>
        changeAfterFirstRead(() => setTransferEnabled(scenario.criterionId, false)),
    });

    expect(response.status).toBe(409);
    expect(await notificationsOf(scenario.senderId)).toEqual([]);
    expect(await notificationsOf(scenario.recipientId)).toEqual([]);
  });
});
