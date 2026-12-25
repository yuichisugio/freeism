import { env } from "cloudflare:workers";
import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { evaluationCriterionBodySchema } from "../../../shared/contracts/evaluation-criterion";
import {
  createEvaluationCriterion,
  insertAdminMember,
  organizationIdOf,
  postEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import {
  insertAmountVisibility,
  insertLedgerEntry,
  insertPointAccount,
} from "../../test/support/point-ledger";
import { axisOf, createPointPackage } from "../../test/support/point-packages";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { insertPublicUser, removeAllAppAdmins } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 評価軸の業務レコードをD1から読む。
 */
function findCriterionRow(id: string) {
  return env.DB.prepare(
    `SELECT name, description, related_urls, status, is_public, transfer_enabled, exchange_enabled,
      buy_now_enabled, version, updated_by_user_id, status_changed_by_user_id, status_changed_at,
      created_at, updated_at
    FROM evaluation_criterion WHERE id = ?`,
  )
    .bind(id)
    .first();
}

/**
 * 評価軸の計算条件のバージョンを、適用開始時刻の順にD1から読む。
 */
async function findVersionRows(id: string) {
  const { results } = await env.DB.prepare(
    `SELECT id, auto_distribution_mode, minimum_unit, status, effective_at
    FROM evaluation_criterion_version WHERE evaluation_criterion_id = ? ORDER BY effective_at`,
  )
    .bind(id)
    .all();
  return results;
}

/**
 * 評価軸の業務レコードを、テストの前提の状態へD1で直接変える。
 */
async function updateCriterionRow(id: string, columns: Record<string, unknown>): Promise<void> {
  const assignments = Object.keys(columns).map((column) => `${column} = ?`);
  await env.DB.prepare(`UPDATE evaluation_criterion SET ${assignments.join(", ")} WHERE id = ?`)
    .bind(...Object.values(columns), id)
    .run();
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

/**
 * 評価軸の更新を送る。
 */
function patchCriterion(browser: TestBrowser, id: string, body: unknown): Promise<Response> {
  return sendJson(browser, "PATCH", `/api/v1/evaluation-criteria/${id}`, body);
}

/**
 * 評価軸の完全削除を送る。
 */
function deleteCriterion(browser: TestBrowser, id: string, expectedVersion: unknown) {
  return browser.fetch(
    `/api/v1/evaluation-criteria/${id}?expectedVersion=${String(expectedVersion)}`,
    { method: "DELETE" },
  );
}

/**
 * 評価軸の詳細を取得する。
 * 成功の応答の本文は、`shared/contracts`の評価軸の詳細の本文の定義で検査する。
 */
async function queryCriterion(browser: TestBrowser, id: string, body: unknown = {}) {
  const response = await sendJson(browser, "QUERY", `/api/v1/evaluation-criteria/${id}`, body);
  if (response.ok) v.parse(evaluationCriterionBodySchema, await response.clone().json());
  return response;
}

/**
 * 評価軸の作成・更新・削除・詳細の取得を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除のapi
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 */
describe("評価軸の作成", () => {
  it("省いた項目を初期値にし、本体・Organization・作成者の管理者所属・最初のバージョンを保存する", async () => {
    const auditLogs = captureAuditLogs();
    const { browser, userId } = await signInAsNewUser();

    const response = await postEvaluationCriterion(browser, {
      name: "チームへの貢献",
      description: "チームを助けた人を評価する",
    });

    expect(response.status).toBe(201);
    const { data } = await response.json<{ data: { id: string; version: number } }>();
    expect(data).toEqual({ id: expect.any(String), version: 1 });
    const row = await findCriterionRow(data.id);
    expect(row).toMatchObject({
      name: "チームへの貢献",
      description: "チームを助けた人を評価する",
      related_urls: "[]",
      status: "INACTIVE",
      is_public: 0,
      transfer_enabled: 1,
      exchange_enabled: 1,
      buy_now_enabled: 1,
      version: 1,
      updated_by_user_id: userId,
      status_changed_by_user_id: null,
      status_changed_at: null,
    });
    expect(await findVersionRows(data.id)).toEqual([
      {
        id: expect.stringMatching(/^ecver_/),
        auto_distribution_mode: "OWN_SHARE",
        minimum_unit: "1",
        status: "INACTIVE",
        effective_at: row?.created_at,
      },
    ]);
    const organization = await env.DB.prepare("SELECT name, slug FROM organization WHERE id = ?")
      .bind(await organizationIdOf(data.id))
      .first();
    expect(organization).toEqual({
      name: "evaluation-criterion",
      slug: `evaluation-criterion-${data.id}`,
    });
    const { results: members } = await env.DB.prepare(
      "SELECT user_id, role FROM member WHERE organization_id = ?",
    )
      .bind(await organizationIdOf(data.id))
      .all();
    expect(members).toEqual([{ user_id: userId, role: "evaluationCriterionAdmin" }]);
    expect(auditLogs()).toEqual([
      expect.objectContaining({
        operation: "createEvaluationCriterion",
        resourceType: "EVALUATION_CRITERION",
        outcome: "SUCCESS",
        code: "OK",
      }),
    ]);
  });

  it("指定した設定を保存し、名前・説明をNFCへ正規化し、最小単位を正規化した十進数で保存する", async () => {
    const { browser } = await signInAsNewUser();

    const response = await postEvaluationCriterion(browser, {
      name: "é の軸",
      description: " 前後の空白を残す ",
      relatedUrl: ["https://example.com/a", "https://example.com/b"],
      status: "ACTIVE",
      isPublic: true,
      transferEnabled: false,
      exchangeEnabled: false,
      buyNowEnabled: false,
      autoDistributionMode: "ADDITIONAL_ISSUANCE",
      minimumUnit: "0.5000",
    });

    expect(response.status).toBe(201);
    const { data } = await response.json<{ data: { id: string } }>();
    expect(await findCriterionRow(data.id)).toMatchObject({
      name: "é の軸",
      description: " 前後の空白を残す ",
      related_urls: JSON.stringify(["https://example.com/a", "https://example.com/b"]),
      status: "ACTIVE",
      is_public: 1,
      transfer_enabled: 0,
      exchange_enabled: 0,
      buy_now_enabled: 0,
    });
    expect(await findVersionRows(data.id)).toEqual([
      expect.objectContaining({
        auto_distribution_mode: "ADDITIONAL_ISSUANCE",
        minimum_unit: "0.5",
        status: "ACTIVE",
      }),
    ]);
  });

  it("同じIdempotency-Keyの再送には、評価軸を増やさずに保存した結果を返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const send = () =>
      sendJson(
        browser,
        "POST",
        "/api/v1/evaluation-criteria",
        { name: "再送の軸", description: "説明" },
        { "idempotency-key": "same-key" },
      );

    const first = await send();
    const retried = await send();

    expect(retried.status).toBe(201);
    expect((await retried.json<{ data: unknown }>()).data).toEqual(
      (await first.json<{ data: unknown }>()).data,
    );
    const count = await env.DB.prepare(
      "SELECT count(*) AS count FROM evaluation_criterion WHERE updated_by_user_id = ?",
    )
      .bind(userId)
      .first("count");
    expect(count).toBe(1);
  });

  it("Idempotency-Keyがない要求は、400 IDEMPOTENCY_KEY_REQUIRED で拒否する", async () => {
    const { browser } = await signInAsNewUser();

    const response = await sendJson(browser, "POST", "/api/v1/evaluation-criteria", {
      name: "軸",
      description: "説明",
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REQUIRED" });
  });

  it("未ログインの要求は、401 AUTHENTICATION_REQUIRED で拒否する", async () => {
    const response = await postEvaluationCriterion(createTestBrowser(), {
      name: "軸",
      description: "説明",
    });

    expect(response.status).toBe(401);
  });

  it.each([
    ["名前がない", { name: undefined }, "name"],
    ["名前が31文字", { name: "あ".repeat(31) }, "name"],
    ["説明が空", { description: "" }, "description"],
    ["説明が201文字", { description: "あ".repeat(201) }, "description"],
    ["関連URLがHTTPSでない", { relatedUrl: ["http://example.com"] }, "relatedUrl.0"],
    [
      "関連URLが2,049文字",
      { relatedUrl: [`https://example.com/${"a".repeat(2_029)}`] },
      "relatedUrl.0",
    ],
    [
      "関連URLが21件",
      { relatedUrl: Array.from({ length: 21 }, (_, i) => `https://example.com/${i}`) },
      "relatedUrl",
    ],
    ["最小単位が小数5桁", { minimumUnit: "0.00001" }, "minimumUnit"],
    ["最小単位が0", { minimumUnit: "0" }, "minimumUnit"],
    ["最小単位が負数", { minimumUnit: "-1" }, "minimumUnit"],
    ["利用状態が対象外の値", { status: "DELETED" }, "status"],
  ])("%sの要求は、422 VALIDATION_FAILED で拒否する", async (_, body, field) => {
    const { browser } = await signInAsNewUser();

    const response = await postEvaluationCriterion(browser, {
      name: "軸",
      description: "説明",
      ...body,
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: [expect.objectContaining({ field })],
    });
  });
});

describe("評価軸の詳細の取得", () => {
  it("公開の軸は未ログインでも取得でき、非公開の人物を隠し、対象軸だけの計算構成を返す", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser, {
      name: "公開の軸",
      description: "説明",
      relatedUrl: ["https://example.com"],
      isPublic: true,
      minimumUnit: "0.25",
    });
    const publicAdmin = await insertPublicUser({ name: "公開の管理者" });
    await insertAdminMember(id, publicAdmin, Date.now() + 1_000);

    const response = await queryCriterion(createTestBrowser(), id);

    expect(response.status).toBe(200);
    const body = await response.json<{ data: Record<string, unknown>; meta: unknown }>();
    expect(body.data).toEqual({
      type: "EVALUATION_CRITERION",
      id,
      name: "公開の軸",
      description: "説明",
      relatedUrl: ["https://example.com"],
      isPublic: true,
      status: "INACTIVE",
      editable: false,
      transferEnabled: true,
      exchangeEnabled: true,
      buyNowEnabled: true,
      autoDistributionMode: "OWN_SHARE",
      minimumUnit: "0.25",
      createdAt: expect.stringMatching(/Z$/),
      updatedAt: expect.stringMatching(/Z$/),
      version: 1,
      admins: [
        { hidden: true, addedAt: expect.any(String) },
        { hidden: false, userId: publicAdmin, name: "公開の管理者", addedAt: expect.any(String) },
      ],
      updatedBy: { hidden: true },
      statusChangedBy: null,
      statusChangedAt: null,
      monthlyEvaluationSettings: [],
      calculation: [
        {
          evaluationCriterionId: id,
          weight: 1,
          minimumUnit: "0.25",
          status: "INACTIVE",
          buyNowEnabled: true,
          isPublic: true,
          anonymized: false,
          name: "公開の軸",
        },
      ],
    });
    expect(body.meta).toEqual({
      requestId: response.headers.get("x-request-id"),
      page: 1,
      pageSize: 20,
      hasPrevious: false,
      hasNext: false,
    });
  });

  it("非公開の軸は、管理者以外には404を返し、管理者には非公開の人物も表示して返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const other = await signInAsNewUser();

    const hidden = await queryCriterion(other.browser, id);
    const managed = await queryCriterion(browser, id);

    expect(hidden.status).toBe(404);
    expect(await hidden.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    expect(managed.status).toBe(200);
    expect(await managed.json()).toMatchObject({
      data: {
        editable: true,
        admins: [{ hidden: false, userId, name: "仮ユーザー" }],
        updatedBy: { hidden: false, userId, name: "仮ユーザー" },
      },
    });
  });

  it("管理者に登録されていないappAdminも、非公開の軸を管理用の範囲で取得できる", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const appAdmin = await signInAsAppAdmin();

    const response = await queryCriterion(appAdmin.browser, id);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { editable: true } });
  });

  it("管理者は、追加日時の古い順、同じ時刻はユーザーIDの順に並べる", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const addedAt = Date.now() + 1_000;
    const later = ["b-admin", "a-admin"];
    for (const adminId of later) {
      await insertPublicUser({ id: adminId });
      await insertAdminMember(id, adminId, addedAt);
    }

    const response = await queryCriterion(browser, id);

    const { data } = await response.json<{ data: { admins: { userId: string }[] } }>();
    expect(data.admins.map((admin) => admin.userId)).toEqual([userId, "a-admin", "b-admin"]);
  });

  it.each([
    ["存在しない軸", "missing", {}, 404],
    ["0のページ", null, { page: 0 }, 422],
    ["13月の評価対象月", null, { evaluationMonth: "2026-13" }, 422],
  ])("%sの要求は拒否する", async (_, missingId, body, status) => {
    const { browser } = await signInAsNewUser();
    const id = missingId ?? (await createEvaluationCriterion(browser));

    const response = await queryCriterion(browser, id, body);

    expect(response.status).toBe(status);
  });
});

describe("評価軸の更新", () => {
  it("名前だけの変更は、バージョンを足さずに更新番号と最終更新者を更新する", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const other = await signInAsNewUser();
    await insertAdminMember(id, other.userId);

    const response = await patchCriterion(other.browser, id, {
      expectedVersion: 1,
      name: "新しい名前",
      relatedUrl: [],
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { id, version: 2 } });
    expect(await findCriterionRow(id)).toMatchObject({
      name: "新しい名前",
      version: 2,
      updated_by_user_id: other.userId,
      status_changed_by_user_id: null,
    });
    expect(await findVersionRows(id)).toHaveLength(1);
  });

  it("利用状態の変更は、新しいバージョンを足し、停止・再開した人と日時を保存して監査ログへ記録する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser, { minimumUnit: "0.5" });
    const auditLogs = captureAuditLogs();

    const response = await patchCriterion(browser, id, { expectedVersion: 1, status: "ACTIVE" });

    expect(response.status).toBe(200);
    const row = await findCriterionRow(id);
    expect(row).toMatchObject({
      status: "ACTIVE",
      version: 2,
      status_changed_by_user_id: userId,
      status_changed_at: row?.updated_at,
    });
    const versions = await findVersionRows(id);
    expect(versions).toEqual([
      expect.objectContaining({ status: "INACTIVE", minimum_unit: "0.5" }),
      expect.objectContaining({
        status: "ACTIVE",
        minimum_unit: "0.5",
        auto_distribution_mode: "OWN_SHARE",
      }),
    ]);
    expect(Number(versions[1]?.effective_at)).toBeGreaterThan(Number(versions[0]?.effective_at));
    expect(auditLogs()).toEqual([
      expect.objectContaining({
        operation: "updateEvaluationCriterion",
        outcome: "SUCCESS",
        previousStatus: "INACTIVE",
        nextStatus: "ACTIVE",
      }),
    ]);
  });

  it("最小単位・分配方式の変更は、新しいバージョンに現在の利用状態を引き継ぐ", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);

    await patchCriterion(browser, id, {
      expectedVersion: 1,
      minimumUnit: "0.0001",
      autoDistributionMode: "ADDITIONAL_ISSUANCE",
    });

    expect((await findVersionRows(id)).at(-1)).toMatchObject({
      minimum_unit: "0.0001",
      auto_distribution_mode: "ADDITIONAL_ISSUANCE",
      status: "INACTIVE",
    });
    expect(await findCriterionRow(id)).toMatchObject({ status_changed_by_user_id: null });
  });

  it("現在と同じ計算条件の指定は、バージョンを足さない", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);

    const response = await patchCriterion(browser, id, {
      expectedVersion: 1,
      status: "INACTIVE",
      minimumUnit: "1.0",
      autoDistributionMode: "OWN_SHARE",
    });

    expect(response.status).toBe(200);
    expect(await findVersionRows(id)).toHaveLength(1);
    expect(await findCriterionRow(id)).toMatchObject({
      version: 2,
      status_changed_by_user_id: null,
    });
  });

  it("現在の更新番号と違う要求は、409 VERSION_CONFLICT で拒否し、変更しない", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    await patchCriterion(browser, id, { expectedVersion: 1, name: "1回目" });

    const response = await patchCriterion(browser, id, { expectedVersion: 1, name: "再送" });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "VERSION_CONFLICT" });
    expect(await findCriterionRow(id)).toMatchObject({ name: "1回目", version: 2 });
  });

  it.each([
    ["公開の軸", 1, 403, "PERMISSION_DENIED"],
    ["非公開の軸", 0, 404, "RESOURCE_NOT_FOUND"],
  ])("管理者でない利用者による%sの更新は、%iで拒否する", async (_, isPublic, status, code) => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    await updateCriterionRow(id, { is_public: isPublic });
    const other = await signInAsNewUser();

    const response = await patchCriterion(other.browser, id, { expectedVersion: 1, name: "変更" });

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ code });
  });

  it("appAdminは、管理者に登録されていなくても更新できる", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const appAdmin = await signInAsAppAdmin();

    const response = await patchCriterion(appAdmin.browser, id, {
      expectedVersion: 1,
      isPublic: true,
    });

    expect(response.status).toBe(200);
    expect(await findCriterionRow(id)).toMatchObject({ is_public: 1 });
  });

  it.each([
    ["更新番号だけ", { expectedVersion: 1 }],
    ["更新番号がない", { name: "変更" }],
    ["項目にnull", { expectedVersion: 1, description: null }],
  ])("%sの要求は、権限の判定より先に422で拒否する", async (_, body) => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const other = await signInAsNewUser();

    const response = await patchCriterion(other.browser, id, body);

    expect(response.status).toBe(422);
  });
});

describe("評価軸の完全削除", () => {
  it("参照のない軸は、本体・バージョン・管理者所属・Organizationを削除し、204を返す", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const organizationId = await organizationIdOf(id);
    const auditLogs = captureAuditLogs();

    const response = await deleteCriterion(browser, id, 1);

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(await findCriterionRow(id)).toBeNull();
    expect(await findVersionRows(id)).toEqual([]);
    const remaining = await env.DB.prepare(
      `SELECT (SELECT count(*) FROM organization WHERE id = ?1)
        + (SELECT count(*) FROM member WHERE organization_id = ?1) AS count`,
    )
      .bind(organizationId)
      .first("count");
    expect(remaining).toBe(0);
    expect(auditLogs()).toEqual([
      expect.objectContaining({ operation: "deleteEvaluationCriterion", outcome: "SUCCESS" }),
    ]);

    const retried = await deleteCriterion(browser, id, 1);
    expect(retried.status).toBe(404);
  });

  it.each([
    [
      "交換倍率の交換元",
      (id: string, other: string) =>
        `INSERT INTO exchange_rate (source_evaluation_criterion_id, target_evaluation_criterion_id, multiplier, created_at, updated_at) VALUES ('${id}', '${other}', '1', 0, 0)`,
    ],
    [
      "交換倍率の交換先",
      (id: string, other: string) =>
        `INSERT INTO exchange_rate (source_evaluation_criterion_id, target_evaluation_criterion_id, multiplier, created_at, updated_at) VALUES ('${other}', '${id}', '1', 0, 0)`,
    ],
  ])("%sから参照される軸は、409 EVALUATION_CRITERION_IN_USE で拒否する", async (_, insert) => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const other = await createEvaluationCriterion(browser);
    await env.DB.prepare(insert(id, other)).run();

    const response = await deleteCriterion(browser, id, 1);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "EVALUATION_CRITERION_IN_USE" });
    expect(await findCriterionRow(id)).not.toBeNull();
  });

  it.each([
    [
      "ポイント増減履歴",
      (id: string, userId: string) => insertLedgerEntry({ evaluationCriterionId: id, userId }),
    ],
    [
      "残高・累計評価額の口座",
      (id: string, userId: string) => insertPointAccount({ evaluationCriterionId: id, userId }),
    ],
  ])("%sから参照される軸は、409 EVALUATION_CRITERION_IN_USE で拒否する", async (_, insert) => {
    const { browser, userId } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    await insert(id, userId);

    const response = await deleteCriterion(browser, id, 1);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "EVALUATION_CRITERION_IN_USE" });
    expect(await findCriterionRow(id)).not.toBeNull();
  });

  it("金額の公開設定だけがある軸は削除し、その公開設定も一緒に削除する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    await insertAmountVisibility({ userId, evaluationCriterionId: id, isBalancePublic: true });

    const response = await deleteCriterion(browser, id, 1);

    expect(response.status).toBe(204);
    const visibilityCount = await env.DB.prepare(
      "SELECT count(*) AS count FROM point_amount_visibility WHERE evaluation_criterion_id = ?",
    )
      .bind(id)
      .first("count");
    expect(visibilityCount).toBe(0);
  });

  it("過去のバージョンを含むパッケージの構成から参照される軸は、409 EVALUATION_CRITERION_IN_USE で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const other = await createEvaluationCriterion(browser);
    const pointPackage = await createPointPackage(browser, [axisOf(id)]);
    await sendJson(browser, "PATCH", `/api/v1/point-packages/${pointPackage}`, {
      expectedVersion: 1,
      components: [axisOf(other)],
    });

    const response = await deleteCriterion(browser, id, 1);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "EVALUATION_CRITERION_IN_USE" });
  });

  it("現在の更新番号と違う要求は、409 VERSION_CONFLICT で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);

    const response = await deleteCriterion(browser, id, 2);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "VERSION_CONFLICT" });
    expect(await findCriterionRow(id)).not.toBeNull();
  });

  it.each([["0"], ["abc"]])("更新番号が %j の要求は、422で拒否する", async (expectedVersion) => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);

    const response = await deleteCriterion(browser, id, expectedVersion);

    expect(response.status).toBe(422);
  });

  it("管理者でない利用者による公開の軸の削除は、403 PERMISSION_DENIED で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser, { isPublic: true });
    const other = await signInAsNewUser();

    const response = await deleteCriterion(other.browser, id, 1);

    expect(response.status).toBe(403);
  });
});
