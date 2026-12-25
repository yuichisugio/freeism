import { env } from "cloudflare:workers";
import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { pointPackageBodySchema } from "../../../shared/contracts/point-package";
import { putAutoDistributionSetting } from "../../test/support/auto-distribution";
import { createEvaluationCriterion, sendJson } from "../../test/support/evaluation-criteria";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import {
  axisOf,
  createPointPackage,
  insertAxisVersion,
  insertPackageAdminMember,
  insertPublicAxes,
  insertPublicPackage,
  packageOf,
  packageOrganizationIdOf,
  postPointPackage,
} from "../../test/support/point-packages";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { removeAllAppAdmins } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * パッケージの業務レコードをD1から読む。
 */
function findPackageRow(id: string) {
  return env.DB.prepare(
    `SELECT name, description, related_urls, status, is_public, version, updated_by_user_id,
      created_at, updated_at
    FROM point_package WHERE id = ?`,
  )
    .bind(id)
    .first();
}

/**
 * パッケージのバージョンと、その構成を表示順にD1から読む。
 * バージョンは適用開始時刻の順に並べる。
 */
async function findVersionRows(id: string) {
  const { results: versions } = await env.DB.prepare(
    "SELECT id, status, effective_at FROM point_package_version WHERE point_package_id = ? ORDER BY effective_at",
  )
    .bind(id)
    .all<{ id: string; status: string; effective_at: number }>();
  return Promise.all(
    versions.map(async (version) => {
      const { results: components } = await env.DB.prepare(
        `SELECT component_type, evaluation_criterion_id, child_point_package_id, weight, display_order
        FROM point_package_component_version WHERE point_package_version_id = ? ORDER BY display_order`,
      )
        .bind(version.id)
        .all();
      return { ...version, components };
    }),
  );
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
 * パッケージの詳細を取得する。
 * 成功の応答の本文は、`shared/contracts`のパッケージの詳細の本文の定義で検査する。
 */
async function queryPackage(browser: TestBrowser, id: string, body: unknown = {}) {
  const response = await sendJson(browser, "QUERY", `/api/v1/point-packages/${id}`, body);
  if (response.ok) v.parse(pointPackageBodySchema, await response.clone().json());
  return response;
}

/**
 * パッケージの更新を送る。
 */
function patchPackage(browser: TestBrowser, id: string, body: unknown): Promise<Response> {
  return sendJson(browser, "PATCH", `/api/v1/point-packages/${id}`, body);
}

/**
 * パッケージの完全削除を送る。
 */
function deletePackage(browser: TestBrowser, id: string, expectedVersion: unknown) {
  return browser.fetch(`/api/v1/point-packages/${id}?expectedVersion=${String(expectedVersion)}`, {
    method: "DELETE",
  });
}

/**
 * 構成の誤りとして返す`errors`を読む。
 */
async function errorsOf(response: Response) {
  return (await response.json<{ errors: unknown[] }>()).errors;
}

/**
 * パッケージの作成・更新・削除・詳細の取得を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの管理api
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1point-packagespointpackageid
 */
describe("パッケージの作成", () => {
  it("省いた項目を初期値にし、本体・Organization・作成者の管理者所属・正規化した割合の最初のバージョンを保存する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const own = await createEvaluationCriterion(browser);
    const other = await signInAsNewUser();
    const publicAxis = await createEvaluationCriterion(other.browser, { isPublic: true });
    const auditLogs = captureAuditLogs();

    const response = await postPointPackage(browser, {
      name: "e\u0301 のパッケージ",
      components: [axisOf(publicAxis, 6), axisOf(own, 2)],
    });

    expect(response.status).toBe(201);
    const { data } = await response.json<{ data: { id: string; version: number } }>();
    expect(data).toEqual({ id: expect.any(String), version: 1 });
    const row = await findPackageRow(data.id);
    expect(row).toMatchObject({
      name: "é のパッケージ",
      description: null,
      related_urls: "[]",
      status: "INACTIVE",
      is_public: 0,
      version: 1,
      updated_by_user_id: userId,
    });
    expect(await findVersionRows(data.id)).toEqual([
      {
        id: expect.stringMatching(/^pkgver_/),
        status: "INACTIVE",
        effective_at: row?.created_at,
        components: [
          {
            component_type: "AXIS",
            evaluation_criterion_id: publicAxis,
            child_point_package_id: null,
            weight: 3,
            display_order: 0,
          },
          {
            component_type: "AXIS",
            evaluation_criterion_id: own,
            child_point_package_id: null,
            weight: 1,
            display_order: 1,
          },
        ],
      },
    ]);
    const organizationId = await packageOrganizationIdOf(data.id);
    expect(
      await env.DB.prepare("SELECT name, slug FROM organization WHERE id = ?")
        .bind(organizationId)
        .first(),
    ).toEqual({ name: "point-package", slug: `point-package-${data.id}` });
    const { results: members } = await env.DB.prepare(
      "SELECT user_id, role FROM member WHERE organization_id = ?",
    )
      .bind(organizationId)
      .all();
    expect(members).toEqual([{ user_id: userId, role: "packageAdmin" }]);
    expect(auditLogs()).toEqual([
      expect.objectContaining({
        operation: "createPointPackage",
        resourceType: "POINT_PACKAGE",
        outcome: "SUCCESS",
      }),
    ]);
  });

  it("指定した設定を保存し、空の説明はNULLとして保存する", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);

    const id = await createPointPackage(browser, [axisOf(axis)], {
      description: "",
      relatedUrl: ["https://example.com/package"],
      status: "ACTIVE",
      isPublic: true,
    });

    expect(await findPackageRow(id)).toMatchObject({
      description: null,
      related_urls: JSON.stringify(["https://example.com/package"]),
      status: "ACTIVE",
      is_public: 1,
    });
    expect(await findVersionRows(id)).toEqual([expect.objectContaining({ status: "ACTIVE" })]);
  });

  it("同じIdempotency-Keyの再送には、パッケージを増やさずに保存した結果を返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const send = () =>
      sendJson(
        browser,
        "POST",
        "/api/v1/point-packages",
        { name: "再送", components: [axisOf(axis)] },
        { "idempotency-key": "same-package-key" },
      );

    const first = await send();
    const auditLogs = captureAuditLogs();
    const retried = await send();

    expect(retried.status).toBe(201);
    expect((await retried.json<{ data: unknown }>()).data).toEqual(
      (await first.json<{ data: unknown }>()).data,
    );
    const count = await env.DB.prepare(
      "SELECT count(*) AS count FROM point_package WHERE updated_by_user_id = ?",
    )
      .bind(userId)
      .first("count");
    expect(count).toBe(1);
    expect(auditLogs()).toEqual([]);
  });

  it.each([
    ["31文字の名前", { name: "あ".repeat(31) }],
    ["501文字の説明", { description: "あ".repeat(501) }],
    ["HTTPSでない関連URL", { relatedUrl: ["http://example.com"] }],
    ["空の構成", { components: [] }],
    ["0の割合", { components: [axisOf("x", 0)] }],
    ["整数でない割合", { components: [axisOf("x", 1.5)] }],
    ["種類に対応するIDのない構成要素", { components: [{ type: "PACKAGE", weight: 1 }] }],
  ])("%sの要求は、422 VALIDATION_FAILED で拒否する", async (_, body) => {
    const { browser } = await signInAsNewUser();

    const response = await postPointPackage(browser, {
      name: "パッケージ",
      components: [axisOf("x")],
      ...body,
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("重複した構成要素と、使えない構成要素を、項目のパスとともに返す", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const other = await signInAsNewUser();
    const othersPrivateAxis = await createEvaluationCriterion(other.browser);
    const auditLogs = captureAuditLogs();

    const duplicated = await postPointPackage(browser, {
      name: "重複",
      components: [axisOf(axis), axisOf(axis, 2)],
    });
    const unavailable = await postPointPackage(browser, {
      name: "使えない要素",
      components: [axisOf(axis), axisOf(othersPrivateAxis), packageOf("missing")],
    });

    expect(duplicated.status).toBe(422);
    expect(await errorsOf(duplicated)).toEqual([
      {
        field: "components.1.evaluationCriterionId",
        code: "POINT_PACKAGE_COMPONENT_DUPLICATED",
        message: expect.any(String),
      },
    ]);
    expect(unavailable.status).toBe(422);
    expect(await errorsOf(unavailable)).toEqual([
      expect.objectContaining({
        field: "components.1.evaluationCriterionId",
        code: "POINT_PACKAGE_COMPONENT_UNAVAILABLE",
      }),
      expect.objectContaining({
        field: "components.2.pointPackageId",
        code: "POINT_PACKAGE_COMPONENT_UNAVAILABLE",
      }),
    ]);
    expect(auditLogs()).toEqual([
      expect.objectContaining({ operation: "createPointPackage", outcome: "REJECTED" }),
      expect.objectContaining({ operation: "createPointPackage", outcome: "REJECTED" }),
    ]);
  });

  it("停止中の公開要素と、appAdminが管理できる他人の非公開要素は追加できる", async () => {
    const owner = await signInAsNewUser();
    const privateAxis = await createEvaluationCriterion(owner.browser);
    const publicChild = await createPointPackage(owner.browser, [axisOf(privateAxis)], {
      isPublic: true,
    });
    const appAdmin = await signInAsAppAdmin();

    const response = await postPointPackage(appAdmin.browser, {
      name: "appAdminのパッケージ",
      components: [axisOf(privateAxis), packageOf(publicChild)],
    });

    expect(response.status).toBe(201);
  });

  it("割合の合計が安全整数を超える構成は、POINT_PACKAGE_LIMIT_EXCEEDED で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const first = await createEvaluationCriterion(browser);
    const second = await createEvaluationCriterion(browser);

    const response = await postPointPackage(browser, {
      name: "大きな割合",
      components: [axisOf(first, Number.MAX_SAFE_INTEGER), axisOf(second, 1)],
    });

    expect(response.status).toBe(422);
    expect(await errorsOf(response)).toEqual([
      expect.objectContaining({ field: "components", code: "POINT_PACKAGE_LIMIT_EXCEEDED" }),
    ]);
  });

  it("展開で辿る構成行が1,000件を超える構成は、POINT_PACKAGE_LIMIT_EXCEEDED で拒否する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const axes = await insertPublicAxes(userId, 1_000);
    const child = await insertPublicPackage(userId, axes.slice(0, 999));
    const large = await insertPublicPackage(userId, axes);

    const withinLimit = await postPointPackage(browser, {
      name: "上限ちょうど",
      components: [packageOf(child)],
    });
    const overLimit = await postPointPackage(browser, {
      name: "上限を超える",
      components: [packageOf(large)],
    });

    expect(withinLimit.status).toBe(201);
    expect(overLimit.status).toBe(422);
    expect(await errorsOf(overLimit)).toEqual([
      expect.objectContaining({ field: "components", code: "POINT_PACKAGE_LIMIT_EXCEEDED" }),
    ]);
  });

  it("直接の構成1,000件に、関連URLと説明を最大まで入れた作成も、本文の上限に収まる", async () => {
    const { browser, userId } = await signInAsNewUser();
    const axes = await insertPublicAxes(userId, 1_000);
    // 割合は、1,000件の合計が安全整数に収まる最大の桁数にする。
    const weight = Math.floor(Number.MAX_SAFE_INTEGER / 1_000);
    const body = {
      name: "𠮷".repeat(30),
      description: "𠮷".repeat(500),
      relatedUrl: Array.from(
        { length: 20 },
        (_, index) => `https://example.com/${String(index).padEnd(2_028, "a")}`,
      ),
      components: axes.map((axis) => axisOf(axis, weight)),
    };

    const response = await postPointPackage(browser, body);

    expect(new TextEncoder().encode(JSON.stringify(body)).length).toBeGreaterThan(131_072);
    expect(response.status).toBe(201);
  });

  it("未ログインの要求は、401 AUTHENTICATION_REQUIRED で拒否する", async () => {
    const response = await postPointPackage(createTestBrowser(), {
      name: "パッケージ",
      components: [axisOf("x")],
    });

    expect(response.status).toBe(401);
  });
});

describe("パッケージの詳細の取得", () => {
  /**
   * 仕様の応答例と同じ構成を作る。
   * Pは公開・有効で「X軸1・非公開の子Q3」、Qは「X軸1・非公開で停止中のY軸1」とし、作成者がすべてを管理する。
   */
  async function createExample() {
    const owner = await signInAsNewUser();
    const x = await createEvaluationCriterion(owner.browser, {
      name: "X軸",
      isPublic: true,
      status: "ACTIVE",
      minimumUnit: "0.0001",
    });
    const y = await createEvaluationCriterion(owner.browser, {
      name: "Y軸",
      minimumUnit: "0.0001",
    });
    const q = await createPointPackage(owner.browser, [axisOf(x), axisOf(y)], { name: "Q" });
    const p = await createPointPackage(owner.browser, [axisOf(x), packageOf(q, 3)], {
      name: "研究への貢献",
      relatedUrl: ["https://example.com/package"],
      isPublic: true,
      status: "ACTIVE",
    });
    return { owner, x, y, q, p };
  }

  it("公開のパッケージは未ログインでも取得でき、閲覧できない非公開の要素を匿名名と元の割合で返す", async () => {
    const { x, y, p } = await createExample();

    // 計算は評価軸IDの順に並べ、匿名名は計算の並び順から決める。
    const expectedCalculation = [
      {
        evaluationCriterionId: x,
        weight: 5,
        minimumUnit: "0.0001",
        status: "ACTIVE",
        buyNowEnabled: true,
        isPublic: true,
        anonymized: false,
        name: "X軸",
      },
      {
        evaluationCriterionId: y,
        weight: 3,
        minimumUnit: "0.0001",
        status: "INACTIVE",
        buyNowEnabled: true,
        isPublic: false,
        anonymized: true,
        name: "",
      },
    ].toSorted((left, right) =>
      left.evaluationCriterionId < right.evaluationCriterionId ? -1 : 1,
    );
    const yIndex = expectedCalculation.findIndex((item) => item.evaluationCriterionId === y);
    expectedCalculation[yIndex]!.name = `匿名${"AB"[yIndex]}の評価軸`;

    const response = await queryPackage(createTestBrowser(), p);

    expect(response.status).toBe(200);
    const body = await response.json<{ data: Record<string, unknown>; meta: unknown }>();
    expect(body.data).toEqual({
      type: "POINT_PACKAGE",
      id: p,
      name: "研究への貢献",
      description: null,
      relatedUrl: ["https://example.com/package"],
      isPublic: true,
      status: "ACTIVE",
      editable: false,
      createdAt: expect.stringMatching(/Z$/),
      updatedAt: expect.stringMatching(/Z$/),
      version: 1,
      admins: [{ hidden: true, addedAt: expect.any(String) }],
      updatedBy: { hidden: true },
      totalWeight: 4,
      components: [
        {
          type: "AXIS",
          evaluationCriterionId: x,
          name: "X軸",
          anonymized: false,
          weight: 1,
          displayOrder: 0,
          status: "ACTIVE",
        },
        {
          type: "PACKAGE",
          name: "匿名Bのパッケージ",
          anonymized: true,
          weight: 3,
          displayOrder: 1,
        },
      ],
      calculation: expectedCalculation,
    });
    expect(body.meta).toEqual({
      requestId: response.headers.get("x-request-id"),
      page: 1,
      pageSize: 20,
      hasPrevious: false,
      hasNext: false,
    });
  });

  it("親だけの管理者には、匿名の要素にもIDを返し、子の名前と計算の匿名表示は外さない", async () => {
    const { owner, y, q, p } = await createExample();
    const parentAdmin = await signInAsNewUser();
    await insertPackageAdminMember(p, parentAdmin.userId);

    const asParentAdmin = await queryPackage(parentAdmin.browser, p);
    const asOwner = await queryPackage(owner.browser, p);

    expect(await asParentAdmin.json()).toMatchObject({
      data: {
        editable: true,
        components: [
          { anonymized: false },
          { type: "PACKAGE", pointPackageId: q, name: "匿名Bのパッケージ", anonymized: true },
        ],
        calculation: expect.arrayContaining([
          expect.objectContaining({ evaluationCriterionId: y, anonymized: true }),
        ]),
      },
    });
    expect(await asOwner.json()).toMatchObject({
      data: {
        editable: true,
        updatedBy: { hidden: false, userId: owner.userId },
        components: [
          { anonymized: false },
          { pointPackageId: q, name: "Q", anonymized: false, status: "INACTIVE" },
        ],
        calculation: expect.arrayContaining([
          expect.objectContaining({ evaluationCriterionId: y, anonymized: false, name: "Y軸" }),
        ]),
      },
    });
  });

  it("直接の構成要素をページに分け、匿名名は全構成の表示順で決め、計算は全件を返す", async () => {
    const { p } = await createExample();

    const response = await queryPackage(createTestBrowser(), p, { page: 2, pageSize: 1 });

    const body = await response.json<{ data: Record<string, unknown[]>; meta: unknown }>();
    expect(body.data.components).toEqual([
      expect.objectContaining({ displayOrder: 1, name: "匿名Bのパッケージ" }),
    ]);
    expect(body.data.calculation).toHaveLength(2);
    expect(body.meta).toMatchObject({ page: 2, pageSize: 1, hasPrevious: true, hasNext: false });
  });

  it("非公開のパッケージは、管理者以外には404を返し、appAdminには管理用の範囲で返す", async () => {
    const { owner, q } = await createExample();
    const other = await signInAsNewUser();
    const appAdmin = await signInAsAppAdmin();

    const anonymous = await queryPackage(createTestBrowser(), q);
    const hidden = await queryPackage(other.browser, q);
    const managed = await queryPackage(appAdmin.browser, q);

    expect(anonymous.status).toBe(404);
    expect(hidden.status).toBe(404);
    expect(await hidden.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    expect(managed.status).toBe(200);
    expect(await managed.json()).toMatchObject({
      data: { editable: true, admins: [{ hidden: false, userId: owner.userId }] },
    });
  });

  it.each([
    [999, 200, undefined],
    [1_000, 409, "POINT_PACKAGE_LIMIT_EXCEEDED"],
  ])(
    "子の更新で子の構成が%i件になった親の取得は、展開の合計が1,000件を超えるときだけ失敗させる",
    async (childCount, status, code) => {
      const { browser, userId } = await signInAsNewUser();
      const axes = await insertPublicAxes(userId, childCount);
      const child = await insertPublicPackage(userId, axes.slice(0, 1));
      const parent = await createPointPackage(browser, [packageOf(child)], { isPublic: true });
      await insertAxisVersion(child, axes, 1);

      const response = await queryPackage(browser, parent);

      expect(response.status).toBe(status);
      expect((await response.json<{ code?: string }>()).code).toBe(code);
    },
  );

  it.each([
    ["存在しないパッケージ", "missing", {}, 404],
    ["0のページ", null, { page: 0 }, 422],
    ["1,001件のページ", null, { pageSize: 1_001 }, 422],
  ])("%sの要求は拒否する", async (_, missingId, body, status) => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const id = missingId ?? (await createPointPackage(browser, [axisOf(axis)]));

    const response = await queryPackage(browser, id, body);

    expect(response.status).toBe(status);
  });
});

describe("パッケージの更新", () => {
  it("名前だけの変更は、バージョンを足さずに更新番号と最終更新者を更新する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const id = await createPointPackage(browser, [axisOf(axis)]);

    const response = await patchPackage(browser, id, {
      expectedVersion: 1,
      name: "新しい名前",
      description: null,
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { id, version: 2 } });
    expect(await findPackageRow(id)).toMatchObject({
      name: "新しい名前",
      description: null,
      version: 2,
      updated_by_user_id: userId,
    });
    expect(await findVersionRows(id)).toHaveLength(1);
  });

  it("利用状態の変更は、現在の構成を引き継ぐ新しいバージョンを足し、監査ログへ状態の変化を記録する", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const id = await createPointPackage(browser, [axisOf(axis, 2)]);
    const auditLogs = captureAuditLogs();

    const response = await patchPackage(browser, id, { expectedVersion: 1, status: "ACTIVE" });

    expect(response.status).toBe(200);
    const versions = await findVersionRows(id);
    expect(versions.map(({ status, components }) => ({ status, components }))).toEqual([
      { status: "INACTIVE", components: [expect.objectContaining({ weight: 1 })] },
      { status: "ACTIVE", components: [expect.objectContaining({ weight: 1 })] },
    ]);
    expect(versions[1]!.effective_at).toBeGreaterThan(versions[0]!.effective_at);
    expect(await findPackageRow(id)).toMatchObject({ status: "ACTIVE" });
    expect(auditLogs()).toEqual([
      expect.objectContaining({
        operation: "updatePointPackage",
        outcome: "SUCCESS",
        previousStatus: "INACTIVE",
        nextStatus: "ACTIVE",
      }),
    ]);
  });

  it("構成の変更は、正規化した割合の新しいバージョンを足す", async () => {
    const { browser } = await signInAsNewUser();
    const first = await createEvaluationCriterion(browser);
    const second = await createEvaluationCriterion(browser);
    const id = await createPointPackage(browser, [axisOf(first)]);

    const response = await patchPackage(browser, id, {
      expectedVersion: 1,
      components: [axisOf(second, 4), axisOf(first, 2)],
    });

    expect(response.status).toBe(200);
    const versions = await findVersionRows(id);
    expect(versions).toHaveLength(2);
    expect(versions[1]!.components).toEqual([
      expect.objectContaining({ evaluation_criterion_id: second, weight: 2, display_order: 0 }),
      expect.objectContaining({ evaluation_criterion_id: first, weight: 1, display_order: 1 }),
    ]);
  });

  it("表示順だけの変更は、バージョンを足さずに最新のバージョンの表示順を書き換え、同じ構成の指定はバージョンと構成を変えずに更新番号だけを増やす", async () => {
    const { browser } = await signInAsNewUser();
    const first = await createEvaluationCriterion(browser);
    const second = await createEvaluationCriterion(browser);
    const id = await createPointPackage(browser, [axisOf(first), axisOf(second, 3)]);

    const reordered = await patchPackage(browser, id, {
      expectedVersion: 1,
      components: [axisOf(second, 6), axisOf(first, 2)],
    });
    const same = await patchPackage(browser, id, {
      expectedVersion: 2,
      components: [axisOf(second, 3), axisOf(first)],
    });

    expect(reordered.status).toBe(200);
    expect(same.status).toBe(200);
    const versions = await findVersionRows(id);
    expect(versions).toHaveLength(1);
    expect(versions[0]!.components).toEqual([
      expect.objectContaining({ evaluation_criterion_id: second, weight: 3, display_order: 0 }),
      expect.objectContaining({ evaluation_criterion_id: first, weight: 1, display_order: 1 }),
    ]);
    expect(await findPackageRow(id)).toMatchObject({ version: 3 });
  });

  it("後から非公開になった既存の要素は残せるが、新しいパッケージには追加できない", async () => {
    const { browser } = await signInAsNewUser();
    const own = await createEvaluationCriterion(browser);
    const other = await signInAsNewUser();
    const othersAxis = await createEvaluationCriterion(other.browser, { isPublic: true });
    const id = await createPointPackage(browser, [axisOf(othersAxis)]);
    await sendJson(other.browser, "PATCH", `/api/v1/evaluation-criteria/${othersAxis}`, {
      expectedVersion: 1,
      isPublic: false,
    });

    const kept = await patchPackage(browser, id, {
      expectedVersion: 1,
      components: [axisOf(othersAxis), axisOf(own)],
    });
    const added = await postPointPackage(browser, {
      name: "新しいパッケージ",
      components: [axisOf(othersAxis)],
    });

    expect(kept.status).toBe(200);
    expect(added.status).toBe(422);
    expect(await errorsOf(added)).toEqual([
      expect.objectContaining({ code: "POINT_PACKAGE_COMPONENT_UNAVAILABLE" }),
    ]);
  });

  it.each([
    ["自己参照", (self: string, _parent: string) => [packageOf(self)]],
    ["親を経由した間接的な循環", (_self: string, parent: string) => [packageOf(parent)]],
  ])("%sの構成は、POINT_PACKAGE_CYCLE_DETECTED で拒否する", async (_, componentsOf) => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const child = await createPointPackage(browser, [axisOf(axis)]);
    const parent = await createPointPackage(browser, [packageOf(child)]);

    const response = await patchPackage(browser, child, {
      expectedVersion: 1,
      components: [axisOf(axis), ...componentsOf(child, parent)],
    });

    expect(response.status).toBe(422);
    expect(await errorsOf(response)).toEqual([
      expect.objectContaining({
        field: "components.1.pointPackageId",
        code: "POINT_PACKAGE_CYCLE_DETECTED",
      }),
    ]);
    expect(await findVersionRows(child)).toHaveLength(1);
  });

  it("現在の更新番号と違う要求は、409 VERSION_CONFLICT で拒否し、変更しない", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const id = await createPointPackage(browser, [axisOf(axis)]);

    const response = await patchPackage(browser, id, { expectedVersion: 2, name: "変更" });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "VERSION_CONFLICT" });
    expect(await findPackageRow(id)).toMatchObject({ version: 1 });
  });

  it.each([
    ["非公開のパッケージ", false, 404],
    ["公開のパッケージ", true, 403],
  ])("管理者でない利用者による%sの更新は拒否する", async (_, isPublic, status) => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const id = await createPointPackage(browser, [axisOf(axis)], { isPublic });
    const other = await signInAsNewUser();

    const response = await patchPackage(other.browser, id, { expectedVersion: 1, name: "変更" });

    expect(response.status).toBe(status);
  });

  it("appAdminは、管理者に登録されていなくても更新できる", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const id = await createPointPackage(browser, [axisOf(axis)]);
    const appAdmin = await signInAsAppAdmin();

    const response = await patchPackage(appAdmin.browser, id, { expectedVersion: 1, name: "変更" });

    expect(response.status).toBe(200);
  });

  it.each([
    ["更新番号だけ", { expectedVersion: 1 }],
    ["nullの名前", { expectedVersion: 1, name: null }],
  ])("%sの要求は、422で拒否する", async (_, body) => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const id = await createPointPackage(browser, [axisOf(axis)]);

    const response = await patchPackage(browser, id, body);

    expect(response.status).toBe(422);
  });
});

describe("パッケージの完全削除", () => {
  it("参照のないパッケージは、本体・バージョン・構成・管理者所属・Organizationを削除し、子パッケージは残す", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const child = await createPointPackage(browser, [axisOf(axis)]);
    const id = await createPointPackage(browser, [packageOf(child)]);
    const organizationId = await packageOrganizationIdOf(id);
    const auditLogs = captureAuditLogs();

    const response = await deletePackage(browser, id, 1);

    expect(response.status).toBe(204);
    expect(await findPackageRow(id)).toBeNull();
    expect(await findVersionRows(id)).toEqual([]);
    const remaining = await env.DB.prepare(
      `SELECT (SELECT count(*) FROM organization WHERE id = ?1)
        + (SELECT count(*) FROM member WHERE organization_id = ?1)
        + (SELECT count(*) FROM point_package_component_version WHERE child_point_package_id = ?2) AS count`,
    )
      .bind(organizationId, child)
      .first("count");
    expect(remaining).toBe(0);
    expect(await findPackageRow(child)).not.toBeNull();
    expect(auditLogs()).toEqual([
      expect.objectContaining({ operation: "deletePointPackage", outcome: "SUCCESS" }),
    ]);

    const retried = await deletePackage(browser, id, 1);
    expect(retried.status).toBe(404);
  });

  it("過去のバージョンを含む他のパッケージの構成から参照されるパッケージは、409 POINT_PACKAGE_IN_USE で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const child = await createPointPackage(browser, [axisOf(axis)]);
    const parent = await createPointPackage(browser, [packageOf(child)]);
    await patchPackage(browser, parent, { expectedVersion: 1, components: [axisOf(axis)] });

    const response = await deletePackage(browser, child, 1);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "POINT_PACKAGE_IN_USE" });
    expect(await findPackageRow(child)).not.toBeNull();
  });

  it("本人設定の過去のバージョンから参照されるパッケージは、409 POINT_PACKAGE_IN_USE で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const id = await createPointPackage(browser, [axisOf(axis)]);
    await putAutoDistributionSetting(browser, {
      enabled: true,
      distributionBasis: "PERCENT",
      distributionValue: "10",
      targets: [{ pointPackageId: id, weight: 1 }],
    });
    await putAutoDistributionSetting(browser, { enabled: false, targets: [] });

    const response = await deletePackage(browser, id, 1);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "POINT_PACKAGE_IN_USE" });
  });

  it("現在の更新番号と違う要求は、409 VERSION_CONFLICT で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const id = await createPointPackage(browser, [axisOf(axis)]);

    const response = await deletePackage(browser, id, 2);

    expect(response.status).toBe(409);
    expect(await findPackageRow(id)).not.toBeNull();
  });

  it("管理者でない利用者による公開のパッケージの削除は、403 PERMISSION_DENIED で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const id = await createPointPackage(browser, [axisOf(axis)], { isPublic: true });
    const other = await signInAsNewUser();

    const response = await deletePackage(other.browser, id, 1);

    expect(response.status).toBe(403);
  });
});
