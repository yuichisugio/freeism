import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { CountingD1Database } from "../../infrastructure/db/counting-d1-database";
import {
  captureAuditLogs,
  commitCsv,
  csvTextOf,
  previewAndCommitCsv,
  previewCsv,
} from "../../test/support/csv-imports";
import {
  createEvaluationCriterion,
  insertAdminMember,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { notificationsOf } from "../../test/support/notifications";
import { signInAsNewUser } from "../../test/support/oauth-login";
import {
  axisOf,
  createPointPackage,
  insertPackageAdminMember,
  insertPointPackage,
  insertPublicAxes,
  packageOf,
} from "../../test/support/point-packages";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser, removeAllAppAdmins } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

afterEach(() => {
  vi.restoreAllMocks();
});

const OPERATION = "point-packages";

const HEADER = [
  "operation",
  "pointPackageId",
  "expectedVersion",
  "status",
  "isPublic",
  "name",
  "description",
  "relatedUrl",
  "components",
] as const;

type Column = (typeof HEADER)[number];

/**
 * パッケージのCSVの本文を、各行の指定した列だけ値を入れて作る。
 */
function csvOf(...rows: Partial<Record<Column, string>>[]): string {
  return csvTextOf(
    HEADER,
    rows.map((cells) => HEADER.map((column) => cells[column] ?? "")),
  );
}

/**
 * 保存の行の必須の列を、初期値で埋めて作る。
 */
function saveRow(cells: Partial<Record<Column, string>>): Partial<Record<Column, string>> {
  return { operation: "SAVE", status: "INACTIVE", isPublic: "false", name: "パッケージ", ...cells };
}

/**
 * パッケージの詳細を取得する。
 */
async function getPackage(browser: TestBrowser, id: string) {
  const response = await sendJson(browser, "QUERY", `/api/v1/point-packages/${id}`, {});
  return (await response.json<{ data: Record<string, unknown> }>()).data;
}

/**
 * パッケージの行が残っているかを返す。
 */
async function packageExists(id: string): Promise<boolean> {
  const row = await env.DB.prepare("SELECT id FROM point_package WHERE id = ?").bind(id).first();
  return row !== null;
}

// --------------------------------------------------

/**
 * パッケージのCSVの検証を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1csv-importsoperationpreview
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
describe("パッケージのCSVの検証", () => {
  it("作成・更新・削除を、正規化した構成と件数付きで返し、何も保存しない", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const child = await createPointPackage(browser, [axisOf(axis)], { name: "子" });
    const updated = await createPointPackage(browser, [axisOf(axis)], {
      name: "更新する",
      description: "消える説明",
      relatedUrl: ["https://example.com/old"],
    });
    const deleted = await createPointPackage(browser, [axisOf(axis)], { name: "消す" });

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        saveRow({ name: "新規", components: `AXIS:${axis}:2,PACKAGE:${child}:4` }),
        saveRow({
          pointPackageId: updated,
          expectedVersion: "1",
          name: "更新した",
          status: "ACTIVE",
          isPublic: "true",
          components: `AXIS:${axis}:1`,
        }),
        { operation: "DELETE", pointPackageId: deleted, expectedVersion: "1" },
      ),
    );

    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toEqual({
      rowCount: 3,
      rows: [
        {
          row: 2,
          action: "CREATE",
          pointPackageId: null,
          expectedVersion: null,
          name: "新規",
          description: null,
          relatedUrl: [],
          status: "INACTIVE",
          isPublic: false,
          components: [
            { type: "AXIS", id: axis, weight: 1 },
            { type: "PACKAGE", id: child, weight: 2 },
          ],
        },
        {
          row: 3,
          action: "UPDATE",
          pointPackageId: updated,
          expectedVersion: 1,
          name: "更新した",
          description: null,
          relatedUrl: [],
          status: "ACTIVE",
          isPublic: true,
          components: [{ type: "AXIS", id: axis, weight: 1 }],
        },
        { row: 4, action: "DELETE", pointPackageId: deleted, expectedVersion: 1, name: "消す" },
      ],
      summary: { createCount: 1, updateCount: 1, deleteCount: 1 },
      duplicateGroups: [],
      validationHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    expect(await packageExists(deleted)).toBe(true);
  });

  it("ファイルの変更後の構成で循環を検出し、削除する行のパッケージの参照を使えない要素にする", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const first = await createPointPackage(browser, [axisOf(axis)]);
    const second = await createPointPackage(browser, [axisOf(axis)]);
    const deleted = await createPointPackage(browser, [axisOf(axis)]);

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        saveRow({ pointPackageId: first, expectedVersion: "1", components: `PACKAGE:${second}:1` }),
        saveRow({ pointPackageId: second, expectedVersion: "1", components: `PACKAGE:${first}:1` }),
        saveRow({ components: `AXIS:${axis}:1,PACKAGE:${deleted}:1` }),
        { operation: "DELETE", pointPackageId: deleted, expectedVersion: "1" },
      ),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: [
        { row: 2, field: "components", code: "POINT_PACKAGE_CYCLE_DETECTED" },
        { row: 3, field: "components", code: "POINT_PACKAGE_CYCLE_DETECTED" },
        { row: 4, field: "components", code: "POINT_PACKAGE_COMPONENT_UNAVAILABLE" },
      ],
    });
  });

  it("同じIDの重複・権限・versionの誤りと、構成の重複を全行分まとめて返す", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const own = await createPointPackage(browser, [axisOf(axis)]);
    const { browser: other } = await signInAsNewUser();
    const othersAxis = await createEvaluationCriterion(other, { isPublic: true });
    const othersPublic = await createPointPackage(other, [axisOf(othersAxis)], { isPublic: true });

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        saveRow({ pointPackageId: own, expectedVersion: "2", components: `AXIS:${axis}:1` }),
        { operation: "DELETE", pointPackageId: own, expectedVersion: "1" },
        { operation: "DELETE", pointPackageId: othersPublic, expectedVersion: "1" },
        saveRow({ components: `AXIS:${axis}:1,AXIS:${axis}:2` }),
      ),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      errors: [
        { row: 2, field: "expectedVersion", code: "VERSION_CONFLICT" },
        { row: 3, field: "pointPackageId", code: "CSV_DUPLICATE_TARGET" },
        { row: 4, field: "pointPackageId", code: "PERMISSION_DENIED" },
        { row: 5, field: "components", code: "POINT_PACKAGE_COMPONENT_DUPLICATED" },
      ],
    });
  });

  it("直接の構成要素の合計が1,000件を超えるファイルを、超えた行の POINT_PACKAGE_LIMIT_EXCEEDED にする", async () => {
    const { browser, userId } = await signInAsNewUser();
    const axes = await insertPublicAxes(userId, 1_001);
    const componentsOf = (ids: string[]) => ids.map((id) => `AXIS:${id}:1`).join(",");

    const within = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        saveRow({ components: componentsOf(axes.slice(0, 500)) }),
        saveRow({ components: componentsOf(axes.slice(500, 1_000)) }),
      ),
    );
    const over = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        saveRow({ components: componentsOf(axes.slice(0, 500)) }),
        saveRow({ components: componentsOf(axes.slice(500, 1_001)) }),
      ),
    );

    expect(within.status).toBe(200);
    expect(over.status).toBe(422);
    expect(await over.json()).toMatchObject({
      errors: [{ row: 3, field: "components", code: "POINT_PACKAGE_LIMIT_EXCEEDED" }],
    });
  });

  it("保存の行の必須の列の空欄と、削除の行の設定を、列ごとの入力エラーにする", async () => {
    const { browser } = await signInAsNewUser();

    const response = await previewCsv(
      browser,
      OPERATION,
      csvOf(
        { operation: "SAVE", name: "名前" },
        { operation: "DELETE", pointPackageId: "x", expectedVersion: "1", name: "名前" },
      ),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      errors: [
        { row: 2, field: "status", code: "REQUIRED" },
        { row: 2, field: "isPublic", code: "REQUIRED" },
        { row: 2, field: "components", code: "REQUIRED" },
        { row: 3, field: "name" },
      ],
    });
  });
});

/**
 * 呼び出しを数えるD1を見張り、要求を送ってその要求で作られたPointsのD1の呼び出し回数を返す関数を作る。
 * 認証が使い回すD1は、見張り始めてからそれまでの要求で現れたものとして除く。
 */
function watchPointsD1Calls(): (send: () => Promise<Response>) => Promise<number[]> {
  const prepare = vi.spyOn(CountingD1Database.prototype, "prepare");
  const batch = vi.spyOn(CountingD1Database.prototype, "batch");
  const databasesOf = () =>
    new Set([...prepare.mock.contexts, ...batch.mock.contexts] as CountingD1Database[]);
  return async (send) => {
    const before = databasesOf();
    expect((await send()).status).toBe(200);
    return [...databasesOf()]
      .filter((database) => !before.has(database))
      .map((database) => database.callCount);
  };
}

/**
 * パッケージのCSVの確定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1csv-importsoperation
 */
describe("パッケージのCSVの確定", () => {
  it("行ごとに違う深さ2の子パッケージを持つ20行の検証と確定を、それぞれD1の呼び出し40回以下で終える", async () => {
    const { browser, userId } = await signInAsNewUser();
    const [axis] = await insertPublicAxes(userId, 1);
    const children = await Promise.all(
      Array.from({ length: 20 }, async () => {
        const grandchild = await insertPointPackage(userId, [
          { effectiveAt: 0, components: [{ type: "AXIS", id: axis!, weight: 1 }] },
        ]);
        return insertPointPackage(userId, [
          { effectiveAt: 0, components: [{ type: "PACKAGE", id: grandchild, weight: 1 }] },
        ]);
      }),
    );
    const csv = csvOf(
      ...children.map((child, index) =>
        saveRow({ name: `新規${index}`, components: `PACKAGE:${child}:1` }),
      ),
    );
    const pointsD1CallsOf = watchPointsD1Calls();
    // 認証が使い回すD1を、測る前の要求で現れさせる。
    await previewCsv(browser, OPERATION, csvOf(saveRow({ components: `AXIS:${axis}:1` })));

    let validationHash = "";
    const previewCalls = await pointsD1CallsOf(async () => {
      const response = await previewCsv(browser, OPERATION, csv);
      validationHash = (await response.clone().json<{ data: { validationHash: string } }>()).data
        .validationHash;
      return response;
    });
    const commitCalls = await pointsD1CallsOf(() =>
      commitCsv(browser, OPERATION, csv, validationHash),
    );

    expect(previewCalls.length).toBeGreaterThan(0);
    expect(Math.max(...previewCalls)).toBeLessThanOrEqual(40);
    expect(commitCalls.length).toBeGreaterThan(0);
    expect(Math.max(...commitCalls)).toBeLessThanOrEqual(40);
  });

  it("作成・更新・削除と冪等性の結果を一括で確定し、説明・関連URLの空欄を空にする", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser, { isPublic: true });
    const other = await createEvaluationCriterion(browser, { isPublic: true });
    const updated = await createPointPackage(browser, [axisOf(axis)], {
      description: "消える説明",
      relatedUrl: ["https://example.com/old"],
    });
    const deleted = await createPointPackage(browser, [axisOf(axis)]);
    const csv = csvOf(
      saveRow({
        name: "新規",
        description: "説明",
        relatedUrl: "https://example.com/new",
        components: `AXIS:${axis}:3,PACKAGE:${updated}:6`,
      }),
      saveRow({
        pointPackageId: updated,
        expectedVersion: "1",
        name: "更新した",
        status: "ACTIVE",
        components: `AXIS:${other}:1,AXIS:${axis}:1`,
      }),
      { operation: "DELETE", pointPackageId: deleted, expectedVersion: "1" },
    );
    const preview = await previewCsv(browser, OPERATION, csv);
    const { validationHash } = (await preview.json<{ data: { validationHash: string } }>()).data;
    const auditLogs = captureAuditLogs();

    const response = await commitCsv(browser, OPERATION, csv, validationHash, "packages-key");
    const replay = await commitCsv(browser, OPERATION, csv, validationHash, "packages-key");

    expect(response.status).toBe(200);
    const body = await response.json<{
      data: { results: { id: string | null }[] } & Record<string, unknown>;
    }>();
    expect(body.data).toEqual({
      completion: "COMPLETED",
      completedRowCount: 3,
      lastCompletedRow: 4,
      results: [
        { row: 2, action: "CREATE", id: expect.any(String), version: 1 },
        { row: 3, action: "UPDATE", id: updated, version: 2 },
        { row: 4, action: "DELETE", id: null, version: null },
      ],
    });
    expect((await replay.json<{ data: unknown }>()).data).toEqual(body.data);
    expect(await getPackage(browser, body.data.results[0]!.id!)).toMatchObject({
      name: "新規",
      description: "説明",
      relatedUrl: ["https://example.com/new"],
      components: [
        { type: "AXIS", evaluationCriterionId: axis, weight: 1 },
        { type: "PACKAGE", pointPackageId: updated, weight: 2 },
      ],
    });
    expect(await getPackage(browser, updated)).toMatchObject({
      name: "更新した",
      description: null,
      relatedUrl: [],
      status: "ACTIVE",
      version: 2,
      components: [
        { type: "AXIS", evaluationCriterionId: other, weight: 1 },
        { type: "AXIS", evaluationCriterionId: axis, weight: 1 },
      ],
    });
    expect(await packageExists(deleted)).toBe(false);
    expect(auditLogs()).toEqual([
      expect.objectContaining({
        operation: "commitPointPackagesCsv",
        resourceType: "POINT_PACKAGE",
        outcome: "SUCCESS",
        affectedCount: 3,
      }),
    ]);
  });

  it("利用状態の変更を共同管理者へ通知する", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const id = await createPointPackage(browser, [axisOf(axis)], { name: "再開する" });
    const coAdmin = await insertUser();
    await insertPackageAdminMember(id, coAdmin);

    const response = await previewAndCommitCsv(
      browser,
      OPERATION,
      csvOf(
        saveRow({
          pointPackageId: id,
          expectedVersion: "1",
          name: "再開する",
          status: "ACTIVE",
          components: `AXIS:${axis}:1`,
        }),
      ),
    );

    expect(response.status).toBe(200);
    const statusChanges = (await notificationsOf(coAdmin))
      .filter(({ notificationType }) => notificationType === "TARGET_STATUS_CHANGE")
      .map(({ targets, detail }) => ({ targets, detail }));
    expect(statusChanges).toEqual([
      {
        targets: [{ type: "POINT_PACKAGE", id, name: "再開する" }],
        detail: { status: "ACTIVE" },
      },
    ]);
  });

  it("他のパッケージに参照されているパッケージの削除は、409 POINT_PACKAGE_IN_USE で全行を反映しない", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser);
    const child = await createPointPackage(browser, [axisOf(axis)]);
    await createPointPackage(browser, [packageOf(child)]);
    const csv = csvOf(saveRow({ name: "新規", components: `AXIS:${axis}:1` }), {
      operation: "DELETE",
      pointPackageId: child,
      expectedVersion: "1",
    });
    const countPackages = () =>
      env.DB.prepare("SELECT count(*) AS count FROM point_package").first<number>("count");
    const before = await countPackages();

    const response = await previewAndCommitCsv(browser, OPERATION, csv);

    expect(response.status).toBe(409);
    const body = await response.json<Record<string, unknown>>();
    expect(body).toMatchObject({ code: "POINT_PACKAGE_IN_USE" });
    expect(body.errors).toBeUndefined();
    expect(await countPackages()).toBe(before);
  });

  it("共同管理者の評価軸を、管理していない非公開の評価軸として扱わない", async () => {
    const { browser: owner } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(owner);
    const { browser, userId } = await signInAsNewUser();
    await insertAdminMember(axis, userId);

    const response = await previewAndCommitCsv(
      browser,
      OPERATION,
      csvOf(saveRow({ components: `AXIS:${axis}:1` })),
    );

    expect(response.status).toBe(200);
  });
});
