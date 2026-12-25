import { env } from "cloudflare:workers";
import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { exchangeRatesBodySchema } from "../../../shared/contracts/exchange-rates";
import { createEvaluationCriterion, sendJson } from "../../test/support/evaluation-criteria";
import { insertExchangeRate } from "../../test/support/exchange-rates";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { removeAllAppAdmins } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

// D1はテストファイルごとに分かれるため、各テストを交換倍率のない状態から始める。
beforeEach(async () => {
  await env.DB.prepare("DELETE FROM exchange_rate").run();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 交換倍率の行を、交換元・交換先のIDの順にD1から読む。
 */
async function findRateRows() {
  const { results } = await env.DB.prepare(
    `SELECT source_evaluation_criterion_id AS source, target_evaluation_criterion_id AS target,
      multiplier, status, version
    FROM exchange_rate ORDER BY source, target`,
  ).all();
  return results;
}

/**
 * 交換倍率の一覧を取得する。
 * 成功の応答の本文は、`shared/contracts`の交換倍率の一覧の本文の定義で検査する。
 */
async function queryRates(browser: TestBrowser, id: string, body: unknown = {}) {
  const response = await sendJson(
    browser,
    "QUERY",
    `/api/v1/evaluation-criteria/${id}/exchange-rates`,
    body,
  );
  if (response.ok) v.parse(exchangeRatesBodySchema, await response.clone().json());
  return response;
}

/**
 * 交換倍率のまとめての更新を送る。
 */
function patchRates(browser: TestBrowser, items: unknown[]): Promise<Response> {
  return sendJson(browser, "PATCH", "/api/v1/exchange-rates", { items });
}

/**
 * 倍率の保存の要素を作る。
 */
function saveItem(
  source: string,
  target: string,
  { multiplier = "1.5", status = "ACTIVE", expectedVersion = null as number | null } = {},
) {
  return {
    operation: "SAVE",
    sourceEvaluationCriterionId: source,
    targetEvaluationCriterionId: target,
    multiplier,
    status,
    expectedVersion,
  };
}

/**
 * 倍率の完全削除の要素を作る。
 */
function deleteItem(source: string, target: string, expectedVersion = 1) {
  return {
    operation: "DELETE",
    sourceEvaluationCriterionId: source,
    targetEvaluationCriterionId: target,
    expectedVersion,
  };
}

/**
 * 監査ログの出力を捕まえ、記録した項目の一覧を返す関数を作る。
 */
function captureAuditLogs(): () => Record<string, unknown>[] {
  const output = vi.spyOn(console, "info").mockImplementation(() => {});
  return () =>
    output.mock.calls
      .map(([entry]) => entry as Record<string, unknown>)
      .filter((entry) => entry.event === "AUDIT");
}

// --------------------------------------------------

/**
 * 交換倍率の一覧の取得を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidexchange-rates
 */
describe("交換倍率の一覧の取得", () => {
  it("両方の軸が公開の設定を、相手の軸の名前順に、交換の可否と理由を付けて未ログインにも返す", async () => {
    const { browser } = await signInAsNewUser();
    const anchor = await createEvaluationCriterion(browser, { name: "基準", isPublic: true });
    const second = await createEvaluationCriterion(browser, {
      name: "い",
      isPublic: true,
      exchangeEnabled: false,
    });
    const first = await createEvaluationCriterion(browser, { name: "あ", isPublic: true });
    const hidden = await createEvaluationCriterion(browser, { name: "う" });
    await insertExchangeRate(anchor, second, { multiplier: "0.5", status: "DISABLED" });
    await insertExchangeRate(first, anchor, { multiplier: "2", version: 3 });
    await insertExchangeRate(anchor, hidden);

    const response = await queryRates(createTestBrowser(), anchor);

    expect(response.status).toBe(200);
    const body = await response.json<{ data: unknown[]; meta: unknown }>();
    expect(body.data).toEqual([
      {
        source: { evaluationCriterionId: first, name: "あ" },
        target: { evaluationCriterionId: anchor, name: "基準" },
        multiplier: "2",
        status: "ACTIVE",
        version: 3,
        exchangeAvailable: true,
        unavailableReasons: [],
        editable: false,
      },
      {
        source: { evaluationCriterionId: anchor, name: "基準" },
        target: { evaluationCriterionId: second, name: "い" },
        multiplier: "0.5",
        status: "DISABLED",
        version: 1,
        exchangeAvailable: false,
        unavailableReasons: ["RATE_DISABLED", "TARGET_EXCHANGE_DISABLED"],
        editable: false,
      },
    ]);
    expect(body.meta).toEqual({
      requestId: response.headers.get("x-request-id"),
      page: 1,
      pageSize: 20,
      hasPrevious: false,
      hasNext: false,
    });
  });

  it("非公開の軸を含む設定は、その軸を管理できる人だけに返し、編集の可否は交換先の軸で判定する", async () => {
    const owner = await signInAsNewUser();
    const anchor = await createEvaluationCriterion(owner.browser, { isPublic: true });
    const other = await signInAsNewUser();
    const privateAxis = await createEvaluationCriterion(other.browser, {
      name: "非公開",
      exchangeEnabled: false,
    });
    await insertExchangeRate(privateAxis, anchor);
    await insertExchangeRate(anchor, privateAxis);

    const ownerView = await queryRates(owner.browser, anchor);
    const otherView = await queryRates(other.browser, anchor);

    expect((await ownerView.json<{ data: unknown[] }>()).data).toEqual([]);
    expect((await otherView.json<{ data: unknown[] }>()).data).toEqual([
      expect.objectContaining({
        target: { evaluationCriterionId: privateAxis, name: "非公開" },
        unavailableReasons: ["TARGET_EXCHANGE_DISABLED"],
        editable: true,
      }),
      expect.objectContaining({
        source: { evaluationCriterionId: privateAxis, name: "非公開" },
        unavailableReasons: ["SOURCE_EXCHANGE_DISABLED"],
        editable: false,
      }),
    ]);
  });

  it("appAdminには、管理者でない非公開の軸を含む設定も編集できる形で返す", async () => {
    const { browser } = await signInAsNewUser();
    const anchor = await createEvaluationCriterion(browser);
    const target = await createEvaluationCriterion(browser);
    await insertExchangeRate(anchor, target);
    const admin = await signInAsAppAdmin();

    const response = await queryRates(admin.browser, anchor);

    expect((await response.json<{ data: unknown[] }>()).data).toEqual([
      expect.objectContaining({ editable: true }),
    ]);
  });

  it("20件ずつ返し、同じ名前の相手はIDの順に並べる", async () => {
    const { browser } = await signInAsNewUser();
    const anchor = await createEvaluationCriterion(browser, { isPublic: true });
    const others: string[] = [];
    for (let index = 0; index < 21; index += 1) {
      others.push(await createEvaluationCriterion(browser, { name: "同名", isPublic: true }));
    }
    for (const other of others) await insertExchangeRate(anchor, other);
    const sortedIds = [...others].sort();

    const firstPage = await queryRates(browser, anchor);
    const secondPage = await queryRates(browser, anchor, { page: 2 });

    const first = await firstPage.json<{
      data: { target: { evaluationCriterionId: string } }[];
      meta: { hasNext: boolean };
    }>();
    expect(first.data.map((rate) => rate.target.evaluationCriterionId)).toEqual(
      sortedIds.slice(0, 20),
    );
    expect(first.meta.hasNext).toBe(true);
    const second = await secondPage.json<{
      data: { target: { evaluationCriterionId: string } }[];
      meta: { hasPrevious: boolean; hasNext: boolean };
    }>();
    expect(second.data.map((rate) => rate.target.evaluationCriterionId)).toEqual(
      sortedIds.slice(20),
    );
    expect(second.meta).toMatchObject({ hasPrevious: true, hasNext: false });
  });

  it("方向を指定すると、指定した軸が交換元または交換先の設定だけを返し、省略すると両方を返す", async () => {
    const { browser } = await signInAsNewUser();
    const anchor = await createEvaluationCriterion(browser, { name: "基準", isPublic: true });
    const first = await createEvaluationCriterion(browser, { name: "あ", isPublic: true });
    const second = await createEvaluationCriterion(browser, { name: "い", isPublic: true });
    const third = await createEvaluationCriterion(browser, { name: "う", isPublic: true });
    await insertExchangeRate(anchor, first);
    await insertExchangeRate(first, anchor);
    await insertExchangeRate(anchor, second);
    await insertExchangeRate(third, anchor);
    const pairsOf = async (response: Response) =>
      (
        await response.json<{
          data: {
            source: { evaluationCriterionId: string };
            target: { evaluationCriterionId: string };
          }[];
        }>()
      ).data.map((rate) => [rate.source.evaluationCriterionId, rate.target.evaluationCriterionId]);

    const outgoing = await queryRates(browser, anchor, { direction: "SOURCE" });
    const incoming = await queryRates(browser, anchor, { direction: "TARGET" });
    const both = await queryRates(browser, anchor);

    expect(await pairsOf(outgoing)).toEqual([
      [anchor, first],
      [anchor, second],
    ]);
    expect(await pairsOf(incoming)).toEqual([
      [first, anchor],
      [third, anchor],
    ]);
    expect(await pairsOf(both)).toEqual([
      [anchor, first],
      [first, anchor],
      [anchor, second],
      [third, anchor],
    ]);
  });

  it("閲覧できない非公開の軸と、存在しない軸は404を返す", async () => {
    const { browser } = await signInAsNewUser();
    const privateAxis = await createEvaluationCriterion(browser);

    const hidden = await queryRates(createTestBrowser(), privateAxis);
    const missing = await queryRates(browser, "missing");

    expect(hidden.status).toBe(404);
    expect(missing.status).toBe(404);
  });

  it("ページ番号が0の要求は、422 VALIDATION_FAILED で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const anchor = await createEvaluationCriterion(browser, { isPublic: true });

    const response = await queryRates(browser, anchor, { page: 0 });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ errors: [{ field: "page" }] });
  });

  it("不正な方向の要求は、422 VALIDATION_FAILED で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const anchor = await createEvaluationCriterion(browser, { isPublic: true });

    const response = await queryRates(browser, anchor, { direction: "BOTH" });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: [{ field: "direction" }],
    });
  });
});

// --------------------------------------------------

/**
 * 交換倍率のまとめての更新を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1exchange-rates
 */
describe("交換倍率のまとめての更新", () => {
  it("交換先の管理者は、停止中・交換不可の軸の倍率も作成でき、正規化した倍率を保存して監査ログへ記録する", async () => {
    const other = await signInAsNewUser();
    const source = await createEvaluationCriterion(other.browser, {
      isPublic: true,
      exchangeEnabled: false,
    });
    const { browser } = await signInAsNewUser();
    const target = await createEvaluationCriterion(browser);
    const auditLogs = captureAuditLogs();

    const response = await patchRates(browser, [saveItem(source, target, { multiplier: "1.50" })]);

    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toEqual({
      results: [
        {
          action: "CREATE",
          sourceEvaluationCriterionId: source,
          targetEvaluationCriterionId: target,
          multiplier: "1.5",
          status: "ACTIVE",
          version: 1,
        },
      ],
    });
    expect(await findRateRows()).toContainEqual({
      source,
      target,
      multiplier: "1.5",
      status: "ACTIVE",
      version: 1,
    });
    expect(auditLogs()).toEqual([
      expect.objectContaining({
        operation: "updateExchangeRates",
        resourceType: "EXCHANGE_RATE",
        outcome: "SUCCESS",
      }),
    ]);
  });

  it("更新・無効化・完全削除をまとめて確定し、無効化では指定した倍率を残す", async () => {
    const { browser } = await signInAsNewUser();
    const [a, b, c] = [
      await createEvaluationCriterion(browser),
      await createEvaluationCriterion(browser),
      await createEvaluationCriterion(browser),
    ];
    await insertExchangeRate(a, b, { multiplier: "2", version: 2 });
    await insertExchangeRate(b, a);
    await insertExchangeRate(a, c);

    const response = await patchRates(browser, [
      saveItem(a, b, { multiplier: "3", expectedVersion: 2 }),
      saveItem(b, a, { multiplier: "1", status: "DISABLED", expectedVersion: 1 }),
      deleteItem(a, c),
    ]);

    expect(response.status).toBe(200);
    expect((await response.json<{ data: { results: unknown[] } }>()).data.results).toEqual([
      expect.objectContaining({ action: "UPDATE", multiplier: "3", version: 3 }),
      expect.objectContaining({ action: "UPDATE", status: "DISABLED", version: 2 }),
      {
        action: "DELETE",
        sourceEvaluationCriterionId: a,
        targetEvaluationCriterionId: c,
        multiplier: null,
        status: null,
        version: null,
      },
    ]);
    const rows = await findRateRows();
    expect(rows).toHaveLength(2);
    expect(rows).toContainEqual({
      source: a,
      target: b,
      multiplier: "3",
      status: "ACTIVE",
      version: 3,
    });
    expect(rows).toContainEqual({
      source: b,
      target: a,
      multiplier: "1",
      status: "DISABLED",
      version: 2,
    });
  });

  it("1件でも失敗した要求は、ほかの要素も保存せず、失敗した要素の位置を返す", async () => {
    const { browser } = await signInAsNewUser();
    const [a, b, c] = [
      await createEvaluationCriterion(browser),
      await createEvaluationCriterion(browser),
      await createEvaluationCriterion(browser),
    ];
    await insertExchangeRate(a, b, { version: 2 });

    const response = await patchRates(browser, [
      saveItem(a, c),
      saveItem(a, b, { expectedVersion: 1 }),
      saveItem(c, b),
    ]);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "VERSION_CONFLICT", itemIndexes: [1] });
    expect(await findRateRows()).toEqual([
      { source: a, target: b, multiplier: "1", status: "ACTIVE", version: 2 },
    ]);
  });

  it("既にある組の新規作成と、ない組の更新は409、ない組の削除は404で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const [a, b] = [
      await createEvaluationCriterion(browser),
      await createEvaluationCriterion(browser),
    ];
    await insertExchangeRate(a, b);

    const created = await patchRates(browser, [saveItem(a, b)]);
    const updated = await patchRates(browser, [saveItem(b, a, { expectedVersion: 1 })]);
    const deleted = await patchRates(browser, [deleteItem(b, a)]);

    expect(created.status).toBe(409);
    expect(updated.status).toBe(409);
    expect(await deleted.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND", itemIndexes: [0] });
  });

  it("交換元の管理者は、その軸から出る設定を削除できるが、保存はできない", async () => {
    const targetOwner = await signInAsNewUser();
    const target = await createEvaluationCriterion(targetOwner.browser, { isPublic: true });
    const { browser } = await signInAsNewUser();
    const source = await createEvaluationCriterion(browser);
    await insertExchangeRate(source, target);

    const saved = await patchRates(browser, [saveItem(source, target, { expectedVersion: 1 })]);
    const deleted = await patchRates(browser, [deleteItem(source, target)]);

    expect(saved.status).toBe(403);
    expect(await saved.json()).toMatchObject({ code: "PERMISSION_DENIED", itemIndexes: [0] });
    expect(deleted.status).toBe(200);
    expect(await findRateRows()).toEqual([]);
  });

  it("交換先を管理できない非公開の軸と、閲覧できない非公開の交換元は404で拒否する", async () => {
    const other = await signInAsNewUser();
    const privateAxis = await createEvaluationCriterion(other.browser);
    const { browser } = await signInAsNewUser();
    const own = await createEvaluationCriterion(browser);
    const ownTarget = await createEvaluationCriterion(browser);

    const response = await patchRates(browser, [
      saveItem(own, ownTarget),
      saveItem(own, privateAxis),
      saveItem(privateAxis, ownTarget),
    ]);

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      code: "RESOURCE_NOT_FOUND",
      itemIndexes: [1, 2],
    });
    expect(await findRateRows()).toEqual([]);
  });

  it("appAdminは、管理者でない軸の倍率も保存できる", async () => {
    const other = await signInAsNewUser();
    const [a, b] = [
      await createEvaluationCriterion(other.browser),
      await createEvaluationCriterion(other.browser),
    ];
    const admin = await signInAsAppAdmin();

    const response = await patchRates(admin.browser, [saveItem(a, b)]);

    expect(response.status).toBe(200);
  });

  it("未ログインの要求は、401 AUTHENTICATION_REQUIRED で拒否する", async () => {
    const response = await patchRates(createTestBrowser(), [saveItem("a", "b")]);

    expect(response.status).toBe(401);
  });

  it.each([
    ["交換元と交換先が同じ", [saveItem("a", "a")], "items.0.targetEvaluationCriterionId"],
    ["倍率が0", [saveItem("a", "b", { multiplier: "0" })], "items.0.multiplier"],
    ["倍率が小数5桁", [saveItem("a", "b", { multiplier: "0.00001" })], "items.0.multiplier"],
    ["保存で倍率がない", [{ ...saveItem("a", "b"), multiplier: undefined }], "items.0.multiplier"],
    ["保存で状態がない", [{ ...saveItem("a", "b"), status: undefined }], "items.0.status"],
    ["削除で倍率を指定した", [{ ...deleteItem("a", "b"), multiplier: "1" }], "items.0.multiplier"],
    [
      "削除で更新番号がnull",
      [{ ...deleteItem("a", "b"), expectedVersion: null }],
      "items.0.expectedVersion",
    ],
    ["同じ組の重複", [saveItem("a", "b"), deleteItem("a", "b")], "items.1"],
    ["要素が0件", [], "items"],
    ["要素が101件", Array.from({ length: 101 }, (_, i) => saveItem("a", `b${i}`)), "items"],
  ])("%sの要求は、422 VALIDATION_FAILED で拒否する", async (_, items, field) => {
    const { browser } = await signInAsNewUser();

    const response = await patchRates(browser, items);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: [expect.objectContaining({ field })],
    });
  });
});
