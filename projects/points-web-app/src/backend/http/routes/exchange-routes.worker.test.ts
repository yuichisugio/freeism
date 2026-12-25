import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { D1ExchangeRepository } from "../../infrastructure/db/repositories/d1-exchange-repository";
import {
  changeMinimumUnit,
  insertAdminMember,
  insertEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { insertExchangeRate } from "../../test/support/exchange-rates";
import { signInAsClosedUser, signInAsNewUser } from "../../test/support/oauth-login";
import { notificationsOf } from "../../test/support/notifications";
import { insertPointAccount } from "../../test/support/point-ledger";
import type { TestBrowser } from "../../test/support/test-browser";

const PREVIEW_PATH = "/api/v1/me/exchanges/preview";
const COMMIT_PATH = "/api/v1/me/exchanges";

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 交換する本人と、交換元（単位1）・交換先（単位0.1）の評価軸、倍率0.35の交換倍率。
 */
interface Scenario {
  browser: TestBrowser;
  userId: string;
  source: string;
  target: string;
}

/**
 * ログインした本人と、仕様の数値例の交換元・交換先の評価軸と倍率を用意する。
 * 本人は交換元に、指定した残高と累計評価額10の口座を持つ。
 */
async function setUp({
  balance = "3",
  targetIsPublic = true,
}: { balance?: string | null; targetIsPublic?: boolean } = {}): Promise<Scenario> {
  const { browser, userId } = await signInAsNewUser();
  const source = await insertEvaluationCriterion({
    name: "交換元の軸",
    updatedByUserId: userId,
    minimumUnits: ["1"],
  });
  const target = await insertEvaluationCriterion({
    name: "交換先の軸",
    updatedByUserId: userId,
    minimumUnits: ["0.1"],
    isPublic: targetIsPublic,
  });
  await insertExchangeRate(source, target, { multiplier: "0.35" });
  if (balance !== null) {
    await insertPointAccount({
      userId,
      evaluationCriterionId: source,
      balance,
      evaluationTotal: "10",
    });
  }
  return { browser, userId, source, target };
}

/**
 * 交換元・交換先と金額から、交換の本文を作る。
 */
function bodyOf(
  { source, target }: Pick<Scenario, "source" | "target">,
  amounts: { sourceAmount?: string; targetAmount?: string },
) {
  return { sourceEvaluationCriterionId: source, targetEvaluationCriterionId: target, ...amounts };
}

/**
 * 交換の確認を送る。
 */
function preview(browser: TestBrowser, body: unknown): Promise<Response> {
  return sendJson(browser, "QUERY", PREVIEW_PATH, body);
}

/**
 * 交換の確定を、指定した`Idempotency-Key`で送る。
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
 * 本人の交換の行を、引き落とし・加算の順にD1から読む。
 */
async function exchangeRowsOf(userId: string) {
  const { results } = await env.DB.prepare(
    `SELECT id, entry_type, evaluation_criterion_id, delta_amount, affects_evaluation_total,
      evaluation_month, origin_ledger_entry_id, target_ledger_entry_id, parent_ledger_entry_id,
      recipient_key, user_id, received_at, created_at, actor_user_id, request_id, idempotency_key,
      input_row_number, exchange_amount_basis, exchange_input_amount
    FROM point_ledger_entry
    WHERE user_id = ? AND entry_type IN ('EXCHANGE_DEBIT', 'EXCHANGE_CREDIT')
    ORDER BY entry_type DESC, created_at`,
  )
    .bind(userId)
    .all<Record<string, unknown>>();
  return results;
}

/**
 * 本人の口座を、評価軸IDごとにD1から読む。
 */
async function accountsOf(userId: string) {
  const { results } = await env.DB.prepare(
    `SELECT evaluation_criterion_id, balance, evaluation_total, version FROM point_account
    WHERE user_id = ?`,
  )
    .bind(userId)
    .all<{
      evaluation_criterion_id: string;
      balance: string;
      evaluation_total: string;
      version: number;
    }>();
  return Object.fromEntries(
    results.map(({ evaluation_criterion_id, ...account }) => [evaluation_criterion_id, account]),
  );
}

/**
 * 交換倍率を、`version`を上げて書き換える。
 */
async function updateRate(source: string, target: string, multiplier: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE exchange_rate SET multiplier = ?, version = version + 1
    WHERE source_evaluation_criterion_id = ? AND target_evaluation_criterion_id = ?`,
  )
    .bind(multiplier, source, target)
    .run();
}

/**
 * 交換倍率を消す。
 */
async function deleteRate(source: string, target: string): Promise<void> {
  await env.DB.prepare(
    "DELETE FROM exchange_rate WHERE source_evaluation_criterion_id = ? AND target_evaluation_criterion_id = ?",
  )
    .bind(source, target)
    .run();
}

/**
 * 評価軸の交換の許可を切り替え、`version`を上げる。
 */
async function setExchangeEnabled(criterionId: string, enabled: boolean): Promise<void> {
  await env.DB.prepare(
    "UPDATE evaluation_criterion SET exchange_enabled = ?, version = version + 1 WHERE id = ?",
  )
    .bind(enabled ? 1 : 0, criterionId)
    .run();
}

/**
 * 確定が最初に状態を読んだ直後に、`change`を1回だけ実行する。
 * 読んだ後・batchの前にほかの要求が条件を変えた場合を再現する。
 */
function changeAfterFirstRead(change: () => Promise<unknown>): void {
  vi.spyOn(D1ExchangeRepository.prototype, "readStateForRows").mockImplementationOnce(
    async function (this: D1ExchangeRepository, ...args) {
      // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
      const state = await this.readStateForRows(...args);
      await change();
      return state;
    },
  );
}

/**
 * 本人の交換の確認・確定の入力・条件・残高の検査と、確定した行・口座・再送を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換のapi
 */
describe("交換の確認", () => {
  it("上限指定では、一組の整数倍の実消費額・実受取額と上限の未使用額・交換後の残高を返し、何も確定しない", async () => {
    const scenario = await setUp();

    const data = await previewData(scenario.browser, bodyOf(scenario, { sourceAmount: "3" }));

    expect(data).toEqual({
      source: {
        evaluationCriterionId: scenario.source,
        name: "交換元の軸",
        minimumUnit: "1",
        balanceAfter: "1",
      },
      target: {
        evaluationCriterionId: scenario.target,
        name: "交換先の軸",
        minimumUnit: "0.1",
        balanceAfter: "0.7",
      },
      sourceAmount: "3",
      consumedAmount: "2",
      receivedAmount: "0.7",
      multiplier: "0.35",
      unusedSourceAmount: "1",
      validationHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(await exchangeRowsOf(scenario.userId)).toEqual([]);
  });

  it("残高が実消費額ちょうどでも交換でき、交換後の残高0と上限の未使用額を区別して返す", async () => {
    const scenario = await setUp({ balance: "2" });

    const data = await previewData(scenario.browser, bodyOf(scenario, { sourceAmount: "3" }));

    expect(data).toMatchObject({
      source: { balanceAfter: "0" },
      consumedAmount: "2",
      unusedSourceAmount: "1",
    });
  });

  it("希望額指定では、希望額以上になる最小の組数で交換し、上限の未使用額を返さない", async () => {
    const scenario = await setUp({ balance: "4" });

    const data = await previewData(scenario.browser, bodyOf(scenario, { targetAmount: "1.1" }));

    expect(data).toMatchObject({
      source: { balanceAfter: "0" },
      target: { balanceAfter: "1.4" },
      targetAmount: "1.1",
      consumedAmount: "4",
      receivedAmount: "1.4",
    });
    expect(data).not.toHaveProperty("unusedSourceAmount");
    expect(data).not.toHaveProperty("sourceAmount");
  });

  it.each([
    [
      "交換元の単位の倍数でない上限",
      { sourceAmount: "2.5" },
      [{ field: "sourceAmount", code: "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT" }],
    ],
    [
      "交換先の単位の倍数でない希望額",
      { targetAmount: "0.05" },
      [{ field: "targetAmount", code: "AMOUNT_NOT_MULTIPLE_OF_MINIMUM_UNIT" }],
    ],
    [
      "一組に満たない上限",
      { sourceAmount: "1" },
      [{ field: "sourceAmount", code: "EXCHANGE_AMOUNT_TOO_SMALL" }],
    ],
  ])("%sは、422 VALIDATION_FAILED を返す", async (_, amounts, errors) => {
    const scenario = await setUp();

    const response = await preview(scenario.browser, bodyOf(scenario, amounts));

    expect(await problemOf(response)).toEqual({ status: 422, code: "VALIDATION_FAILED", errors });
  });

  it.each([
    ["両方の金額", { sourceAmount: "3", targetAmount: "0.7" }],
    ["金額の省略", {}],
    ["0の金額", { sourceAmount: "0" }],
    ["負の金額", { targetAmount: "-1" }],
  ])("%sは、422 VALIDATION_FAILED を返す", async (_, amounts) => {
    const scenario = await setUp();

    const response = await preview(scenario.browser, bodyOf(scenario, amounts));

    expect(await problemOf(response)).toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
  });

  it("交換元と同じ交換先は、422 VALIDATION_FAILED を返す", async () => {
    const scenario = await setUp();

    const response = await preview(
      scenario.browser,
      bodyOf({ source: scenario.source, target: scenario.source }, { sourceAmount: "3" }),
    );

    expect(await problemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [
        { field: "targetEvaluationCriterionId", code: "EXCHANGE_SAME_EVALUATION_CRITERION" },
      ],
    });
  });

  it("閲覧できない非公開の軸と存在しない軸は、区別せずに 422 VALIDATION_FAILED を返す", async () => {
    const scenario = await setUp({ targetIsPublic: false });

    const privateResponse = await preview(
      scenario.browser,
      bodyOf(scenario, { sourceAmount: "3" }),
    );
    const missingResponse = await preview(
      scenario.browser,
      bodyOf({ ...scenario, target: "criterion_missing" }, { sourceAmount: "3" }),
    );

    for (const response of [privateResponse, missingResponse]) {
      expect(await problemOf(response)).toEqual({
        status: 422,
        code: "VALIDATION_FAILED",
        errors: [
          { field: "targetEvaluationCriterionId", code: "EVALUATION_CRITERION_UNAVAILABLE" },
        ],
      });
    }
  });

  it.each([
    [
      "口座を持つ本人",
      ({ userId, target }: Scenario) =>
        insertPointAccount({ userId, evaluationCriterionId: target }),
    ],
    ["管理者", ({ userId, target }: Scenario) => insertAdminMember(target, userId)],
  ])("非公開の軸でも、%sは交換できる", async (_, grant) => {
    const scenario = await setUp({ targetIsPublic: false });
    await grant(scenario);

    const data = await previewData(scenario.browser, bodyOf(scenario, { sourceAmount: "3" }));

    expect(data).toMatchObject({ target: { name: "交換先の軸", balanceAfter: "0.7" } });
  });

  it.each(["source", "target"] as const)(
    "%s の軸が交換を許可していなければ、倍率があっても 409 EXCHANGE_DISABLED を返す",
    async (side) => {
      const scenario = await setUp();
      await setExchangeEnabled(scenario[side], false);

      const response = await preview(scenario.browser, bodyOf(scenario, { sourceAmount: "3" }));

      expect(await problemOf(response)).toMatchObject({ status: 409, code: "EXCHANGE_DISABLED" });
    },
  );

  it.each([
    ["倍率がない", ({ source, target }: Scenario) => deleteRate(source, target)],
    [
      "倍率が DISABLED",
      ({ source, target }: Scenario) =>
        env.DB.prepare(
          "UPDATE exchange_rate SET status = 'DISABLED' WHERE source_evaluation_criterion_id = ? AND target_evaluation_criterion_id = ?",
        )
          .bind(source, target)
          .run(),
    ],
    [
      "逆方向の倍率だけがある",
      async ({ source, target }: Scenario) => {
        await deleteRate(source, target);
        await insertExchangeRate(target, source, { multiplier: "2" });
      },
    ],
  ])("%s場合は、409 EXCHANGE_RATE_UNAVAILABLE を返す", async (_, change) => {
    const scenario = await setUp();
    await change(scenario);

    const response = await preview(scenario.browser, bodyOf(scenario, { sourceAmount: "3" }));

    expect(await problemOf(response)).toMatchObject({
      status: 409,
      code: "EXCHANGE_RATE_UNAVAILABLE",
    });
  });

  it.each([
    ["残高が実消費額未満", "1"],
    ["交換元の口座がない", null],
  ])("%sなら、組数を減らさずに 409 INSUFFICIENT_BALANCE を返す", async (_, balance) => {
    const scenario = await setUp({ balance });

    const response = await preview(scenario.browser, bodyOf(scenario, { sourceAmount: "3" }));

    expect(await problemOf(response)).toMatchObject({ status: 409, code: "INSUFFICIENT_BALANCE" });
  });

  it("退会済みの本人は、確認・確定とも 403 ACCOUNT_CLOSED を返す", async () => {
    const { browser } = await signInAsClosedUser();
    const body = {
      sourceEvaluationCriterionId: "a",
      targetEvaluationCriterionId: "b",
      sourceAmount: "1",
    };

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

describe("交換の確定", () => {
  it("引き落とし・加算の2行と両方の口座を確定し、累計評価額を変えずに確定後の残高を返す", async () => {
    const scenario = await setUp();
    const { browser, userId, source, target } = scenario;

    const response = await previewAndCommit(browser, bodyOf(scenario, { sourceAmount: "3" }));

    expect(response.status).toBe(201);
    const { data } = await response.json<{ data: Record<string, unknown> }>();
    const [debit, credit] = await exchangeRowsOf(userId);
    expect(data).toEqual({
      source: {
        evaluationCriterionId: source,
        name: "交換元の軸",
        minimumUnit: "1",
        balanceAfter: "1",
      },
      target: {
        evaluationCriterionId: target,
        name: "交換先の軸",
        minimumUnit: "0.1",
        balanceAfter: "0.7",
      },
      sourceAmount: "3",
      consumedAmount: "2",
      receivedAmount: "0.7",
      multiplier: "0.35",
      unusedSourceAmount: "1",
      firstLedgerEntryId: debit!.id,
      createdAt: new Date(debit!.created_at as number).toISOString(),
    });
    const common = {
      affects_evaluation_total: 0,
      evaluation_month: null,
      parent_ledger_entry_id: null,
      recipient_key: `USER:${userId}`,
      user_id: userId,
      received_at: debit!.created_at,
      created_at: debit!.created_at,
      idempotency_key: null,
      input_row_number: null,
    };
    expect(debit).toEqual({
      ...common,
      id: debit!.id,
      entry_type: "EXCHANGE_DEBIT",
      evaluation_criterion_id: source,
      delta_amount: "-2",
      origin_ledger_entry_id: debit!.id,
      target_ledger_entry_id: debit!.id,
      actor_user_id: userId,
      request_id: expect.any(String),
      exchange_amount_basis: "SOURCE_AMOUNT",
      exchange_input_amount: "3",
    });
    expect(credit).toEqual({
      ...common,
      id: credit!.id,
      entry_type: "EXCHANGE_CREDIT",
      evaluation_criterion_id: target,
      delta_amount: "0.7",
      origin_ledger_entry_id: debit!.id,
      target_ledger_entry_id: credit!.id,
      actor_user_id: null,
      request_id: null,
      exchange_amount_basis: null,
      exchange_input_amount: null,
    });
    expect(await accountsOf(userId)).toEqual({
      [source]: { balance: "1", evaluation_total: "10", version: 2 },
      [target]: { balance: "0.7", evaluation_total: "0", version: 1 },
    });
  });

  it("希望額指定の基準と入力額を初回行に保存する", async () => {
    const scenario = await setUp({ balance: "5" });

    const response = await previewAndCommit(
      scenario.browser,
      bodyOf(scenario, { targetAmount: "1.1" }),
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      data: { targetAmount: "1.1", consumedAmount: "4", source: { balanceAfter: "1" } },
    });
    const [debit] = await exchangeRowsOf(scenario.userId);
    expect(debit).toMatchObject({
      exchange_amount_basis: "TARGET_AMOUNT",
      exchange_input_amount: "1.1",
    });
  });

  it("本人の履歴に、両軸の増減と適用倍率を1件の交換として返す", async () => {
    const scenario = await setUp();
    const { browser, userId, source, target } = scenario;
    await previewAndCommit(browser, bodyOf(scenario, { sourceAmount: "3" }));

    const response = await sendJson(browser, "QUERY", `/api/v1/users/${userId}/history`, {});

    const { data } = await response.json<{ data: unknown[] }>();
    expect(data).toEqual([
      expect.objectContaining({
        kind: "EXCHANGE",
        exchangeMultiplier: "0.35",
        changes: expect.arrayContaining([
          expect.objectContaining({ evaluationCriterionId: source, deltaAmount: "-2" }),
          expect.objectContaining({ evaluationCriterionId: target, deltaAmount: "0.7" }),
        ]),
      }),
    ]);
    expect((data[0] as { changes: unknown[] }).changes).toHaveLength(2);
  });

  it.each([
    ["倍率", ({ source, target }: Scenario) => updateRate(source, target, "0.5")],
    ["交換先の最小単位", ({ target }: Scenario) => changeMinimumUnit(target, "0.01")],
  ])(
    "確認の後に%sが変わり、交換できる場合は、409 CONFIRMATION_CHANGED を返して確定しない",
    async (_, change) => {
      const scenario = await setUp();

      const response = await previewAndCommit(
        scenario.browser,
        bodyOf(scenario, { sourceAmount: "3" }),
        { beforeCommit: () => change(scenario) },
      );

      expect(await problemOf(response)).toMatchObject({
        status: 409,
        code: "CONFIRMATION_CHANGED",
      });
      expect(await exchangeRowsOf(scenario.userId)).toEqual([]);
    },
  );

  it("確認の後に倍率が消えたら、409 EXCHANGE_RATE_UNAVAILABLE を返す", async () => {
    const scenario = await setUp();

    const response = await previewAndCommit(
      scenario.browser,
      bodyOf(scenario, { sourceAmount: "3" }),
      { beforeCommit: () => deleteRate(scenario.source, scenario.target) },
    );

    expect(await problemOf(response)).toMatchObject({
      status: 409,
      code: "EXCHANGE_RATE_UNAVAILABLE",
    });
  });

  it.each([
    [
      "倍率が変われば、全件を取り消して計算し直し、409 CONFIRMATION_CHANGED",
      ({ source, target }: Scenario) => updateRate(source, target, "0.5"),
      "CONFIRMATION_CHANGED",
    ],
    [
      "倍率が消えれば、全件を取り消して読み直し、409 EXCHANGE_RATE_UNAVAILABLE",
      ({ source, target }: Scenario) => deleteRate(source, target),
      "EXCHANGE_RATE_UNAVAILABLE",
    ],
    [
      "交換先が交換を止めれば、全件を取り消して読み直し、409 EXCHANGE_DISABLED",
      ({ target }: Scenario) => setExchangeEnabled(target, false),
      "EXCHANGE_DISABLED",
    ],
  ])("確定が読んだ後に%sを返す", async (_, change, code) => {
    const scenario = await setUp();

    const response = await previewAndCommit(
      scenario.browser,
      bodyOf(scenario, { sourceAmount: "3" }),
      { beforeCommit: async () => changeAfterFirstRead(() => change(scenario)) },
    );

    expect(await problemOf(response)).toMatchObject({ status: 409, code });
    expect(await exchangeRowsOf(scenario.userId)).toEqual([]);
    expect(await accountsOf(scenario.userId)).toEqual({
      [scenario.source]: { balance: "3", evaluation_total: "10", version: 1 },
    });
  });

  it("確定が読んだ後に口座が更新されたら、読み直して確認項目が同じなら最新の残高で確定する", async () => {
    const scenario = await setUp();

    const response = await previewAndCommit(
      scenario.browser,
      bodyOf(scenario, { sourceAmount: "3" }),
      {
        beforeCommit: async () =>
          changeAfterFirstRead(() =>
            env.DB.prepare(
              "UPDATE point_account SET balance = '5', version = version + 1 WHERE user_id = ? AND evaluation_criterion_id = ?",
            )
              .bind(scenario.userId, scenario.source)
              .run(),
          ),
      },
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ data: { source: { balanceAfter: "3" } } });
    expect(await accountsOf(scenario.userId)).toMatchObject({
      [scenario.source]: { balance: "3", version: 3 },
    });
  });

  it("同じキーの再送は、保存した結果を返して新しい行を作らず、本文が違えば 409 IDEMPOTENCY_KEY_REUSED を返す", async () => {
    const scenario = await setUp({ balance: "10" });
    const body = bodyOf(scenario, { sourceAmount: "3" });
    const { validationHash } = await previewData(scenario.browser, body);
    const idempotencyKey = crypto.randomUUID();

    const first = await commit(scenario.browser, { ...body, validationHash }, idempotencyKey);
    const resent = await commit(scenario.browser, { ...body, validationHash }, idempotencyKey);
    const changedBody = bodyOf(scenario, { sourceAmount: "2" });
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
    expect(await exchangeRowsOf(scenario.userId)).toHaveLength(2);
    expect(await problemOf(changed)).toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("確認と違う validationHash は、409 CONFIRMATION_CHANGED を返す", async () => {
    const scenario = await setUp();

    const response = await commit(
      scenario.browser,
      { ...bodyOf(scenario, { sourceAmount: "3" }), validationHash: "0".repeat(64) },
      crypto.randomUUID(),
    );

    expect(await problemOf(response)).toMatchObject({ status: 409, code: "CONFIRMATION_CHANGED" });
  });
});

/**
 * 交換の結果を、両方の評価軸の増減を持つ1件として本人へ通知することを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 */
describe("交換の結果の通知", () => {
  it("交換元の減少と交換先の増加を、両方の軸を対象にした1件で通知する", async () => {
    const scenario = await setUp();
    const { browser, userId, source, target } = scenario;

    const response = await previewAndCommit(browser, bodyOf(scenario, { sourceAmount: "3" }));

    expect(response.status).toBe(201);
    expect(await notificationsOf(userId)).toEqual([
      expect.objectContaining({
        notificationType: "POINT_RESULT",
        targets: [
          { type: "EVALUATION_CRITERION", id: source, name: "交換元の軸" },
          { type: "EVALUATION_CRITERION", id: target, name: "交換先の軸" },
        ],
        detail: { operation: "EXCHANGE", amounts: { [source]: "-2", [target]: "0.7" } },
      }),
    ]);
  });
});
