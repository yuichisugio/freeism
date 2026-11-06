import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  findAutoDistributionVersions,
  putAutoDistributionSetting,
} from "../../test/support/auto-distribution";
import { captureAuditLogs } from "../../test/support/csv-imports";
import { watchPointsD1Calls } from "../../test/support/d1-calls";
import {
  adminUserIdsOf,
  createEvaluationCriterion,
  insertEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { insertExchangeRate } from "../../test/support/exchange-rates";
import { insertOAuthClient } from "../../test/support/oauth-clients";
import {
  signInAsAppAdmin,
  signInAsClosedUser,
  signInAsNewUser,
} from "../../test/support/oauth-login";
import { insertAmountVisibility, insertPointAccount } from "../../test/support/point-ledger";
import {
  axisOf,
  createPointPackage,
  insertPointPackage,
  packageOf,
  packageOrganizationIdOf,
} from "../../test/support/point-packages";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { insertUser, removeAllAppAdmins, updateUserRow } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

afterEach(() => {
  vi.restoreAllMocks();
});

const PREVIEW_PATH = "/api/v1/me/settings-restores/preview";
const COMMIT_PATH = "/api/v1/me/settings-restores";

let idempotencyKeyCount = 0;

/**
 * エクスポートの`settings`の区画。
 */
interface ExportedSettings {
  profile: Record<string, unknown>;
  pointPackageRegistration: Record<string, unknown>;
  evaluationCriteria: ({ id: string; version: number } & Record<string, unknown>)[];
  pointPackages: ({
    id: string;
    version: number;
    components: Record<string, unknown>[];
  } & Record<string, unknown>)[];
  exchangeRates: Record<string, unknown>[];
  oauthClients: unknown[];
}

/**
 * 確認の応答の`data`。
 */
interface PreviewData {
  plan: Record<string, unknown>[];
  pointPackageRegistration: Record<string, unknown> | null;
  skipped: Record<string, unknown>[];
  validationHash: string;
}

/**
 * 確定した対象の1件。
 */
interface RestoreResult {
  targetType: string;
  action: string;
  sourcePath: string;
  id: string | null;
  version: number | null;
}

/**
 * 本人のデータをJSONエクスポートで取得し、`settings`の区画を返す。
 */
async function exportedSettingsOf(browser: TestBrowser): Promise<ExportedSettings> {
  const response = await sendJson(browser, "QUERY", "/api/v1/me/data-export", {});
  expect(response.status).toBe(200);
  return (await response.json<{ settings: ExportedSettings }>()).settings;
}

/**
 * 設定復元の確認を送る。
 */
function preview(browser: TestBrowser, settings: unknown): Promise<Response> {
  return sendJson(browser, "QUERY", PREVIEW_PATH, { formatVersion: 1, settings });
}

/**
 * 設定復元の確定を送る。
 * キーを指定しなければ、毎回違う`Idempotency-Key`にする。
 */
function commit(
  browser: TestBrowser,
  settings: unknown,
  validationHash: string,
  idempotencyKey = `restore-key-${(idempotencyKeyCount += 1)}`,
): Promise<Response> {
  return sendJson(
    browser,
    "POST",
    COMMIT_PATH,
    { formatVersion: 1, settings, validationHash },
    { "idempotency-key": idempotencyKey },
  );
}

/**
 * 設定復元の確認を送り、200の`data`を返す。
 */
async function previewDataOf(browser: TestBrowser, settings: unknown): Promise<PreviewData> {
  const response = await preview(browser, settings);
  expect(response.status).toBe(200);
  return (await response.json<{ data: PreviewData }>()).data;
}

/**
 * 設定復元を確認してから確定し、200の結果を返す。
 */
async function restore(browser: TestBrowser, settings: unknown): Promise<RestoreResult[]> {
  const { validationHash } = await previewDataOf(browser, settings);
  const response = await commit(browser, settings, validationHash);
  expect(response.status).toBe(200);
  return (await response.json<{ data: { results: RestoreResult[] } }>()).data.results;
}

/**
 * Problem Detailsの状態コードとコードを確かめ、本文を返す。
 */
async function expectProblem(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  const body = await response.json<{ code: string; errors?: Record<string, unknown>[] }>();
  expect(body).toMatchObject({ status, code });
  return body;
}

/**
 * 他人の非公開のパッケージを、標準の処理を通さずにD1へ入れ、そのIDを返す。
 */
async function insertPrivatePackage(ownerId: string, axisId: string): Promise<string> {
  const id = await insertPointPackage(ownerId, [
    { effectiveAt: 0, components: [{ type: "AXIS", id: axisId, weight: 1 }] },
  ]);
  await env.DB.prepare("UPDATE point_package SET is_public = 0 WHERE id = ?").bind(id).run();
  return id;
}

/**
 * パッケージの管理者のユーザーIDをD1から読む。
 */
async function packageAdminIdsOf(pointPackageId: string): Promise<string[]> {
  const { results } = await env.DB.prepare("SELECT user_id FROM member WHERE organization_id = ?")
    .bind(await packageOrganizationIdOf(pointPackageId))
    .all<{ user_id: string }>();
  return results.map((row) => row.user_id);
}

/**
 * 評価軸・パッケージ・交換倍率・プロフィール・金額の公開設定・自動分配を設定した本人を用意する。
 * 評価軸の交換元には、他人の公開の評価軸を使う。
 */
async function setUpOwner() {
  const { browser, userId } = await signInAsNewUser();
  const other = await insertUser();
  const publicSource = await insertEvaluationCriterion({
    updatedByUserId: other,
    name: "公開の交換元",
  });
  const axis = await createEvaluationCriterion(browser, {
    name: "自分の軸",
    status: "ACTIVE",
    isPublic: true,
  });
  const child = await createPointPackage(browser, [axisOf(axis)], { name: "子" });
  const parent = await createPointPackage(browser, [axisOf(axis, 2), packageOf(child, 1)], {
    name: "親",
    status: "ACTIVE",
    isPublic: true,
  });
  await insertExchangeRate(publicSource, axis, { multiplier: "2" });
  await insertPointAccount({ userId, evaluationCriterionId: axis, balance: "5" });
  await insertAmountVisibility({ userId, evaluationCriterionId: axis, isBalancePublic: true });
  const response = await putAutoDistributionSetting(browser, {
    enabled: true,
    distributionBasis: "PERCENT",
    distributionValue: "10",
    targets: [{ pointPackageId: parent, weight: 1 }],
  });
  expect(response.status).toBe(200);
  await updateUserRow(userId, { name: "本人", isProfilePublic: true });
  return { browser, userId, publicSource, axis, child, parent };
}

/**
 * 区画の要素のうち、指定したIDの要素の位置を返す。
 */
function indexOfId(items: readonly { id: string }[], id: string): number {
  return items.findIndex((item) => item.id === id);
}

// --------------------------------------------------

/**
 * 本人認証と退会済みの本人の拒否を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1mesettings-restorespreview
 */
describe("設定復元の認証", () => {
  it("未ログインは、確認も確定も 401 AUTHENTICATION_REQUIRED で拒否する", async () => {
    const browser = createTestBrowser();

    await expectProblem(await preview(browser, {}), 401, "AUTHENTICATION_REQUIRED");
    await expectProblem(await commit(browser, {}, "0".repeat(64)), 401, "AUTHENTICATION_REQUIRED");
  });

  it("退会済みの本人は、確認も確定も 403 ACCOUNT_CLOSED で拒否する", async () => {
    const { browser } = await signInAsClosedUser();

    await expectProblem(await preview(browser, {}), 403, "ACCOUNT_CLOSED");
    await expectProblem(await commit(browser, {}, "0".repeat(64)), 403, "ACCOUNT_CLOSED");
  });
});

/**
 * 同じ本人への復元を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
describe("同じ本人への設定復元", () => {
  it("エクスポートしたファイルは、管理する対象を今のversionで更新する計画にし、確定してもversionと設定を変えない", async () => {
    const { browser, userId, parent } = await setUpOwner();
    await insertOAuthClient({ adminUserIds: [userId] });
    const settings = await exportedSettingsOf(browser);
    const versionsBefore = await findAutoDistributionVersions(userId);
    // OAuthクライアントの区画は、復元の計画に入れず、確定しても変えない。
    expect(settings.oauthClients).toHaveLength(1);

    const data = await previewDataOf(browser, settings);

    expect(data.plan).toEqual([
      {
        order: 1,
        targetType: "PROFILE",
        action: "UPDATE",
        sourcePath: "settings.profile",
        currentVersion: null,
      },
      {
        order: 2,
        targetType: "EVALUATION_CRITERION",
        action: "UPDATE",
        sourcePath: "settings.evaluationCriteria.0",
        currentVersion: 1,
      },
      ...settings.pointPackages.map((_, index) => ({
        order: 3 + index,
        targetType: "POINT_PACKAGE",
        action: "UPDATE",
        sourcePath: `settings.pointPackages.${index}`,
        currentVersion: 1,
      })),
      {
        order: 5,
        targetType: "EXCHANGE_RATE",
        action: "UPDATE",
        sourcePath: "settings.exchangeRates.0",
        currentVersion: 1,
      },
      {
        order: 6,
        targetType: "POINT_PACKAGE_REGISTRATION",
        action: "UPDATE",
        sourcePath: "settings.pointPackageRegistration",
        currentVersion: null,
      },
    ]);
    expect(data.skipped).toEqual([]);
    expect(data.pointPackageRegistration).toEqual({
      enabled: true,
      distributionBasis: "PERCENT",
      distributionValue: "10",
      targets: [
        {
          pointPackageId: parent,
          sourcePath: `settings.pointPackages.${indexOfId(settings.pointPackages, parent)}`,
          weight: 1,
        },
      ],
    });
    expect(data.validationHash).toMatch(/^[0-9a-f]{64}$/);

    const response = await commit(browser, settings, data.validationHash);

    expect(response.status).toBe(200);
    expect((await response.json<{ data: { results: RestoreResult[] } }>()).data.results).toEqual(
      data.plan.map(({ targetType, action, sourcePath }) => ({
        targetType,
        action,
        sourcePath,
        id:
          targetType === "EVALUATION_CRITERION"
            ? settings.evaluationCriteria[0]!.id
            : targetType === "POINT_PACKAGE"
              ? settings.pointPackages[Number((sourcePath as string).split(".").at(-1))]!.id
              : null,
        version: targetType === "PROFILE" || targetType === "POINT_PACKAGE_REGISTRATION" ? null : 1,
      })),
    );
    expect(await exportedSettingsOf(browser)).toEqual(settings);
    expect(await findAutoDistributionVersions(userId)).toEqual(versionsBefore);
  });

  it("ファイルで変えた設定だけを更新し、省いた項目は今の値を保ち、versionを1つ上げる", async () => {
    const { browser, axis } = await setUpOwner();
    const settings = await exportedSettingsOf(browser);
    const {
      relatedUrl: _relatedUrl,
      isPublic: _isPublic,
      ...criterion
    } = settings.evaluationCriteria[0]!;

    const results = await restore(browser, {
      evaluationCriteria: [{ ...criterion, name: "変えた名前", minimumUnit: "0.5" }],
    });

    expect(results).toEqual([
      {
        targetType: "EVALUATION_CRITERION",
        action: "UPDATE",
        sourcePath: "settings.evaluationCriteria.0",
        id: axis,
        version: 2,
      },
    ]);
    const after = await exportedSettingsOf(browser);
    expect(after.evaluationCriteria).toEqual([
      { ...settings.evaluationCriteria[0], name: "変えた名前", minimumUnit: "0.5", version: 2 },
    ]);
    expect(after.pointPackages).toEqual(settings.pointPackages);
    expect(after.profile).toEqual(settings.profile);
  });

  it("登録の順だけを変えると、自動分配の新しいバージョンを作らずに表示順だけを書き換える", async () => {
    const { browser, userId } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser, { status: "ACTIVE", isPublic: true });
    const [first, second] = await Promise.all(
      ["一つ目", "二つ目"].map((name) =>
        createPointPackage(browser, [axisOf(axis)], { name, status: "ACTIVE", isPublic: true }),
      ),
    );
    const registration = {
      enabled: true,
      distributionBasis: "PERCENT",
      distributionValue: "10",
      targets: [
        { pointPackageId: first, weight: 1 },
        { pointPackageId: second, weight: 2 },
      ],
    };
    expect((await putAutoDistributionSetting(browser, registration)).status).toBe(200);
    const versionIdsOf = async () =>
      (await findAutoDistributionVersions(userId)).map(({ id }) => id);
    const versionIdsBefore = await versionIdsOf();
    const reordered = { ...registration, targets: registration.targets.toReversed() };

    const results = await restore(browser, { pointPackageRegistration: reordered });

    expect(results).toEqual([
      expect.objectContaining({ targetType: "POINT_PACKAGE_REGISTRATION", action: "UPDATE" }),
    ]);
    expect(await versionIdsOf()).toEqual(versionIdsBefore);
    expect((await exportedSettingsOf(browser)).pointPackageRegistration).toEqual(reordered);
  });
});

/**
 * 別の本人への復元を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
describe("別の本人への設定復元", () => {
  it("新しいIDで複製して参照を置き換え、本人を管理者にし、口座のない軸の公開設定を飛ばす", async () => {
    const owner = await setUpOwner();
    const settings = await exportedSettingsOf(owner.browser);
    const { browser, userId } = await signInAsNewUser();
    const parentPath = `settings.pointPackages.${indexOfId(settings.pointPackages, owner.parent)}`;
    const childPath = `settings.pointPackages.${indexOfId(settings.pointPackages, owner.child)}`;
    const auditLogs = captureAuditLogs();

    const data = await previewDataOf(browser, settings);

    expect(data.plan.map(({ targetType, action }) => [targetType, action])).toEqual([
      ["PROFILE", "UPDATE"],
      ["EVALUATION_CRITERION", "CREATE"],
      ["POINT_PACKAGE", "CREATE"],
      ["POINT_PACKAGE", "CREATE"],
      ["EXCHANGE_RATE", "CREATE"],
      ["POINT_PACKAGE_REGISTRATION", "UPDATE"],
    ]);
    expect(data.plan.every(({ currentVersion }) => currentVersion === null)).toBe(true);
    expect(data.skipped).toEqual([
      { sourcePath: "settings.profile.points.items.0", code: "POINT_ACCOUNT_NOT_FOUND" },
    ]);
    expect(data.pointPackageRegistration).toMatchObject({
      targets: [{ pointPackageId: null, sourcePath: parentPath, weight: 1 }],
    });
    // 確認だけでは保存しない。
    expect((await exportedSettingsOf(browser)).evaluationCriteria).toEqual([]);

    const response = await commit(browser, settings, data.validationHash);

    expect(response.status).toBe(200);
    const { results } = (await response.json<{ data: { results: RestoreResult[] } }>()).data;
    const idOf = (sourcePath: string) =>
      results.find((result) => result.sourcePath === sourcePath)!.id!;
    const axis = idOf("settings.evaluationCriteria.0");
    const parent = idOf(parentPath);
    const child = idOf(childPath);
    expect(new Set([axis, parent, child]).size).toBe(3);
    expect([axis, parent, child]).not.toContain(owner.axis);
    expect([parent, child]).not.toContain(owner.parent);
    expect([parent, child]).not.toContain(owner.child);
    const restored = await exportedSettingsOf(browser);
    expect(restored.evaluationCriteria).toEqual([
      { ...settings.evaluationCriteria[0], id: axis, version: 1 },
    ]);
    expect(restored.pointPackages.find(({ id }) => id === parent)).toMatchObject({
      name: "親",
      version: 1,
      components: [
        { type: "AXIS", evaluationCriterionId: axis, weight: 2 },
        { type: "PACKAGE", pointPackageId: child, weight: 1 },
      ],
    });
    expect(restored.exchangeRates).toEqual([
      {
        sourceEvaluationCriterionId: owner.publicSource,
        targetEvaluationCriterionId: axis,
        multiplier: "2",
        status: "ACTIVE",
        version: 1,
      },
    ]);
    expect(restored.pointPackageRegistration).toEqual({
      ...settings.pointPackageRegistration,
      targets: [{ pointPackageId: parent, weight: 1 }],
    });
    expect(restored.profile).toEqual({
      ...settings.profile,
      points: { isPublic: false },
    });
    expect(await adminUserIdsOf(axis)).toEqual([userId]);
    expect(await packageAdminIdsOf(parent)).toEqual([userId]);
    expect(await exportedSettingsOf(owner.browser)).toEqual(settings);
    expect(auditLogs()).toContainEqual(
      expect.objectContaining({
        operation: "commitSettingsRestore",
        outcome: "SUCCESS",
        affectedCount: 6,
      }),
    );
  });

  it("appAdminだけで管理できる既存の評価軸は更新せず、新しいIDで複製する", async () => {
    const other = await insertUser();
    const othersAxis = await insertEvaluationCriterion({
      updatedByUserId: other,
      name: "他人の軸",
      isPublic: false,
    });
    const { browser, userId } = await signInAsAppAdmin();
    const settings = {
      evaluationCriteria: [{ id: othersAxis, name: "複製した軸", description: "説明" }],
    };

    const data = await previewDataOf(browser, settings);

    expect(data.plan).toEqual([
      {
        order: 1,
        targetType: "EVALUATION_CRITERION",
        action: "CREATE",
        sourcePath: "settings.evaluationCriteria.0",
        currentVersion: null,
      },
    ]);
    const response = await commit(browser, settings, data.validationHash);
    expect(response.status).toBe(200);
    const [result] = (await response.json<{ data: { results: RestoreResult[] } }>()).data.results;
    expect(result).toMatchObject({ action: "CREATE", version: 1 });
    expect(result!.id).not.toBe(othersAxis);
    expect(await adminUserIdsOf(result!.id!)).toEqual([userId]);
    const original = await env.DB.prepare(
      "SELECT name, version FROM evaluation_criterion WHERE id = ?",
    )
      .bind(othersAxis)
      .first();
    expect(original).toEqual({ name: "他人の軸", version: 1 });
  });

  it("ファイル内で新しく作る非公開の軸と子パッケージを、作成するパッケージの構成に含められる", async () => {
    const { browser, userId } = await signInAsNewUser();
    const settings = {
      evaluationCriteria: [
        { id: "axis-in-file", name: "軸", description: "説明", isPublic: false },
      ],
      pointPackages: [
        {
          id: "parent-in-file",
          name: "親",
          components: [
            { type: "PACKAGE", pointPackageId: "child-in-file", weight: 1 },
            { type: "AXIS", evaluationCriterionId: "axis-in-file", weight: 1 },
          ],
        },
        {
          id: "child-in-file",
          name: "子",
          components: [{ type: "AXIS", evaluationCriterionId: "axis-in-file", weight: 3 }],
        },
      ],
      pointPackageRegistration: {
        enabled: true,
        distributionBasis: "FIXED_AMOUNT",
        distributionValue: "1",
        targets: [{ pointPackageId: "parent-in-file", weight: 2 }],
      },
    };

    const results = await restore(browser, settings);

    const [axis, parent, child] = results.slice(0, 3).map(({ id }) => id!);
    const restored = await exportedSettingsOf(browser);
    expect(restored.pointPackages.find(({ id }) => id === parent)!.components).toEqual([
      { type: "PACKAGE", pointPackageId: child, weight: 1 },
      { type: "AXIS", evaluationCriterionId: axis, weight: 1 },
    ]);
    expect(restored.pointPackages.find(({ id }) => id === child)!.components).toEqual([
      { type: "AXIS", evaluationCriterionId: axis, weight: 1 },
    ]);
    expect(restored.pointPackageRegistration).toEqual({
      enabled: true,
      distributionBasis: "FIXED_AMOUNT",
      distributionValue: "1",
      targets: [{ pointPackageId: parent, weight: 1 }],
    });
    expect(await findAutoDistributionVersions(userId)).toHaveLength(1);
  });
});

/**
 * 参照の解決と検証の誤りを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1mesettings-restorespreview
 */
describe("設定復元の検証", () => {
  it("閲覧できない・存在しないファイル外の参照は、項目の位置を付けた REFERENCE_NOT_FOUND をまとめて返す", async () => {
    const { browser } = await signInAsNewUser();
    const other = await insertUser();
    const privateAxis = await insertEvaluationCriterion({
      updatedByUserId: other,
      isPublic: false,
    });
    const publicAxis = await insertEvaluationCriterion({ updatedByUserId: other });
    const privatePackage = await insertPrivatePackage(other, publicAxis);

    const body = await expectProblem(
      await preview(browser, {
        evaluationCriteria: [{ id: "own", name: "軸", description: "説明" }],
        pointPackages: [
          {
            id: "package",
            name: "パッケージ",
            components: [
              { type: "AXIS", evaluationCriterionId: privateAxis, weight: 1 },
              { type: "AXIS", evaluationCriterionId: publicAxis, weight: 1 },
              { type: "AXIS", evaluationCriterionId: "missing", weight: 1 },
              { type: "PACKAGE", pointPackageId: privatePackage, weight: 1 },
            ],
          },
        ],
        exchangeRates: [
          {
            sourceEvaluationCriterionId: privateAxis,
            targetEvaluationCriterionId: "own",
            multiplier: "1",
            status: "ACTIVE",
          },
          {
            sourceEvaluationCriterionId: "own",
            targetEvaluationCriterionId: publicAxis,
            multiplier: "1",
            status: "ACTIVE",
          },
        ],
        pointPackageRegistration: {
          enabled: false,
          targets: [{ pointPackageId: privatePackage, weight: 1 }],
        },
      }),
      422,
      "VALIDATION_FAILED",
    );

    expect(body.errors).toEqual([
      expect.objectContaining({
        field: "settings.pointPackages.0.components.0.evaluationCriterionId",
        code: "REFERENCE_NOT_FOUND",
      }),
      expect.objectContaining({
        field: "settings.pointPackages.0.components.2.evaluationCriterionId",
        code: "REFERENCE_NOT_FOUND",
      }),
      expect.objectContaining({
        field: "settings.pointPackages.0.components.3.pointPackageId",
        code: "REFERENCE_NOT_FOUND",
      }),
      expect.objectContaining({
        field: "settings.exchangeRates.0.sourceEvaluationCriterionId",
        code: "REFERENCE_NOT_FOUND",
      }),
      expect.objectContaining({
        field: "settings.exchangeRates.1.targetEvaluationCriterionId",
        code: "PERMISSION_DENIED",
      }),
      expect.objectContaining({
        field: "settings.pointPackageRegistration.targets.0.pointPackageId",
        code: "REFERENCE_NOT_FOUND",
      }),
    ]);
  });

  it("構成の循環と重複を、全要素を検証して要素の位置を付けて返す", async () => {
    const { browser } = await signInAsNewUser();
    const axis = await createEvaluationCriterion(browser, { isPublic: true });

    const body = await expectProblem(
      await preview(browser, {
        pointPackages: [
          { id: "a", name: "A", components: [{ type: "PACKAGE", pointPackageId: "b", weight: 1 }] },
          { id: "b", name: "B", components: [{ type: "PACKAGE", pointPackageId: "a", weight: 1 }] },
          {
            id: "c",
            name: "C",
            components: [
              { type: "AXIS", evaluationCriterionId: axis, weight: 1 },
              { type: "AXIS", evaluationCriterionId: axis, weight: 2 },
            ],
          },
        ],
      }),
      422,
      "VALIDATION_FAILED",
    );

    expect(body.errors).toEqual([
      expect.objectContaining({
        field: "settings.pointPackages.0.components.0.pointPackageId",
        code: "POINT_PACKAGE_CYCLE_DETECTED",
      }),
      expect.objectContaining({
        field: "settings.pointPackages.1.components.0.pointPackageId",
        code: "POINT_PACKAGE_CYCLE_DETECTED",
      }),
      expect.objectContaining({
        field: "settings.pointPackages.2.components.1.evaluationCriterionId",
        code: "POINT_PACKAGE_COMPONENT_DUPLICATED",
      }),
    ]);
  });

  it("ファイル内の子パッケージの参照が解決できなくても、それを含む親を検証して 422 で返す", async () => {
    const { browser } = await signInAsNewUser();

    const body = await expectProblem(
      await preview(browser, {
        pointPackages: [
          {
            id: "child",
            name: "子",
            components: [{ type: "AXIS", evaluationCriterionId: "missing", weight: 1 }],
          },
          {
            id: "parent",
            name: "親",
            components: [{ type: "PACKAGE", pointPackageId: "child", weight: 1 }],
          },
        ],
      }),
      422,
      "VALIDATION_FAILED",
    );

    expect(body.errors).toEqual([
      expect.objectContaining({
        field: "settings.pointPackages.0.components.0.evaluationCriterionId",
        code: "REFERENCE_NOT_FOUND",
      }),
    ]);
  });

  it("要求項目の誤りを、ファイル内の項目のパスで返す", async () => {
    const { browser } = await signInAsNewUser();

    const body = await expectProblem(
      await preview(browser, {
        evaluationCriteria: [
          { id: "x", name: "軸", description: "説明" },
          { id: "x", name: "軸", description: "説明" },
        ],
        pointPackages: [
          {
            id: "p",
            name: "",
            components: [{ type: "AXIS", evaluationCriterionId: "x", weight: 1 }],
          },
        ],
      }),
      422,
      "VALIDATION_FAILED",
    );

    expect(body.errors).toEqual([
      expect.objectContaining({ field: "settings.evaluationCriteria.1" }),
      expect.objectContaining({ field: "settings.pointPackages.0.name" }),
    ]);
  });

  it("対応しない形式のバージョンを拒否する", async () => {
    const { browser } = await signInAsNewUser();

    const body = await expectProblem(
      await sendJson(browser, "QUERY", PREVIEW_PATH, { formatVersion: 2, settings: {} }),
      422,
      "VALIDATION_FAILED",
    );

    expect(body.errors).toEqual([expect.objectContaining({ field: "formatVersion" })]);
  });

  it("評価軸とパッケージの合計200件、交換倍率500件を超えると SETTINGS_RESTORE_LIMIT_EXCEEDED とする", async () => {
    const { browser } = await signInAsNewUser();
    const criteria = Array.from({ length: 201 }, (_, index) => ({
      id: `axis-${index}`,
      name: "軸",
      description: "説明",
    }));
    const rates = Array.from({ length: 501 }, (_, index) => ({
      sourceEvaluationCriterionId: `source-${index}`,
      targetEvaluationCriterionId: "target",
      multiplier: "1",
      status: "ACTIVE",
    }));

    const targetsBody = await expectProblem(
      await preview(browser, { evaluationCriteria: criteria }),
      422,
      "VALIDATION_FAILED",
    );
    const ratesBody = await expectProblem(
      await preview(browser, { exchangeRates: rates }),
      422,
      "VALIDATION_FAILED",
    );

    expect(targetsBody.errors).toEqual([
      expect.objectContaining({ field: "settings", code: "SETTINGS_RESTORE_LIMIT_EXCEEDED" }),
    ]);
    expect(ratesBody.errors).toEqual([
      expect.objectContaining({
        field: "settings.exchangeRates",
        code: "SETTINGS_RESTORE_LIMIT_EXCEEDED",
      }),
    ]);
  });

  it("パッケージの構成要素の合計が20,000件を超えると SETTINGS_RESTORE_LIMIT_EXCEEDED とする", async () => {
    const { browser } = await signInAsNewUser();
    const pointPackages = Array.from({ length: 21 }, (_, index) => ({
      id: `package-${index}`,
      name: "パッケージ",
      components: Array.from({ length: 1_000 }, () => ({
        type: "AXIS",
        evaluationCriterionId: "axis",
        weight: 1,
      })),
    }));

    const body = await expectProblem(
      await preview(browser, { pointPackages }),
      422,
      "VALIDATION_FAILED",
    );

    expect(body.errors).toEqual([
      expect.objectContaining({ field: "settings", code: "SETTINGS_RESTORE_LIMIT_EXCEEDED" }),
    ]);
  });

  it("金額の公開設定は1,000件まで受け付け、1,001件は SETTINGS_RESTORE_LIMIT_EXCEEDED とする", async () => {
    const { browser } = await signInAsNewUser();
    const itemsOf = (length: number) =>
      Array.from({ length }, (_, index) => ({
        evaluationCriterionId: `axis-${index}`,
        isBalancePublic: true,
      }));

    const data = await previewDataOf(browser, { profile: { points: { items: itemsOf(1_000) } } });
    const body = await expectProblem(
      await preview(browser, { profile: { points: { items: itemsOf(1_001) } } }),
      422,
      "VALIDATION_FAILED",
    );

    expect(data.skipped).toHaveLength(1_000);
    expect(body.errors).toEqual([
      expect.objectContaining({
        field: "settings.profile.points.items",
        code: "SETTINGS_RESTORE_LIMIT_EXCEEDED",
      }),
    ]);
  });

  it("型の誤りを含む要素で件数の上限を超えても、要素を検証せずに上限の誤り1件だけを返す", async () => {
    const { browser } = await signInAsNewUser();
    const invalidItems = (length: number) => Array.from({ length }, () => ({}));
    const cases = [
      { settings: { exchangeRates: invalidItems(501) }, field: "settings.exchangeRates" },
      { settings: { evaluationCriteria: invalidItems(201) }, field: "settings" },
      {
        settings: {
          pointPackages: Array.from({ length: 21 }, () => ({
            components: Array.from({ length: 1_000 }, () => ({ type: "AXIS" })),
          })),
        },
        field: "settings",
      },
      {
        settings: { profile: { points: { items: invalidItems(1_001) } } },
        field: "settings.profile.points.items",
      },
    ];

    for (const { settings, field } of cases) {
      const body = await expectProblem(await preview(browser, settings), 422, "VALIDATION_FAILED");
      expect(body.errors).toEqual([
        expect.objectContaining({ field, code: "SETTINGS_RESTORE_LIMIT_EXCEEDED" }),
      ]);
    }
  });

  it("ファイル内のIDは64文字まで受け付け、65文字は MAX_LENGTH とする", async () => {
    const { browser } = await signInAsNewUser();
    const longId = "x".repeat(65);

    const data = await previewDataOf(browser, {
      evaluationCriteria: [{ id: "a".repeat(64), name: "軸", description: "説明" }],
    });
    const body = await expectProblem(
      await preview(browser, {
        profile: { points: { items: [{ evaluationCriterionId: longId, isBalancePublic: true }] } },
        pointPackageRegistration: {
          enabled: false,
          targets: [{ pointPackageId: longId, weight: 1 }],
        },
        evaluationCriteria: [{ id: longId, name: "軸", description: "説明" }],
        pointPackages: [
          {
            id: "p",
            name: "パッケージ",
            components: [
              { type: "AXIS", evaluationCriterionId: longId, weight: 1 },
              { type: "PACKAGE", pointPackageId: longId, weight: 1 },
            ],
          },
        ],
        exchangeRates: [
          {
            sourceEvaluationCriterionId: longId,
            targetEvaluationCriterionId: "a",
            multiplier: "1",
            status: "ACTIVE",
          },
        ],
      }),
      422,
      "VALIDATION_FAILED",
    );

    expect(data.plan).toEqual([expect.objectContaining({ action: "CREATE" })]);
    expect(body.errors).toEqual(
      [
        "settings.profile.points.items.0.evaluationCriterionId",
        "settings.pointPackageRegistration.targets.0.pointPackageId",
        "settings.evaluationCriteria.0.id",
        "settings.pointPackages.0.components.0.evaluationCriterionId",
        "settings.pointPackages.0.components.1.pointPackageId",
        "settings.exchangeRates.0.sourceEvaluationCriterionId",
      ].map((field) => expect.objectContaining({ field, code: "MAX_LENGTH" })),
    );
  });

  it("設定とvalidationHashを含む本文が5MiBを超えると 413 で拒否する", async () => {
    const { browser } = await signInAsNewUser();

    await expectProblem(
      await sendJson(browser, "QUERY", PREVIEW_PATH, {
        formatVersion: 1,
        settings: {},
        padding: "a".repeat(5_242_880),
      }),
      413,
      "REQUEST_BODY_TOO_LARGE",
    );
  });
});

/**
 * 確定の照合と再送を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1mesettings-restores
 */
describe("設定復元の確定", () => {
  it("確認の後に更新する対象のversionが変わると、何も保存せずに 409 CONFIRMATION_CHANGED とする", async () => {
    const { browser, axis } = await setUpOwner();
    const settings = await exportedSettingsOf(browser);
    const restoring = {
      ...settings,
      evaluationCriteria: [
        ...settings.evaluationCriteria,
        { id: "new-axis", name: "新しい軸", description: "説明" },
      ],
    };
    const { validationHash } = await previewDataOf(browser, restoring);
    const patched = await sendJson(browser, "PATCH", `/api/v1/evaluation-criteria/${axis}`, {
      expectedVersion: 1,
      name: "別の操作で変えた名前",
    });
    expect(patched.status).toBe(200);

    await expectProblem(
      await commit(browser, restoring, validationHash),
      409,
      "CONFIRMATION_CHANGED",
    );

    const after = await exportedSettingsOf(browser);
    expect(after.evaluationCriteria).toEqual([
      { ...settings.evaluationCriteria[0], name: "別の操作で変えた名前", version: 2 },
    ]);
  });

  it("確認と違う設定を送ると 409 CONFIRMATION_CHANGED とする", async () => {
    const { browser } = await signInAsNewUser();
    const settings = { evaluationCriteria: [{ id: "a", name: "軸", description: "説明" }] };
    const { validationHash } = await previewDataOf(browser, settings);

    await expectProblem(
      await commit(
        browser,
        { evaluationCriteria: [{ id: "a", name: "別の名前", description: "説明" }] },
        validationHash,
      ),
      409,
      "CONFIRMATION_CHANGED",
    );
    expect((await exportedSettingsOf(browser)).evaluationCriteria).toEqual([]);
  });

  it("同じキーの再送には作成したIDを含む同じ結果を返し、重ねて作成しない", async () => {
    const { browser } = await signInAsNewUser();
    const settings = { evaluationCriteria: [{ id: "a", name: "軸", description: "説明" }] };
    const { validationHash } = await previewDataOf(browser, settings);

    const first = await commit(browser, settings, validationHash, "same-restore-key");
    const second = await commit(browser, settings, validationHash, "same-restore-key");

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const firstResults = (await first.json<{ data: { results: RestoreResult[] } }>()).data.results;
    expect((await second.json<{ data: { results: RestoreResult[] } }>()).data.results).toEqual(
      firstResults,
    );
    expect((await exportedSettingsOf(browser)).evaluationCriteria).toEqual([
      expect.objectContaining({ id: firstResults[0]!.id }),
    ]);
    const other = { evaluationCriteria: [{ id: "b", name: "別の軸", description: "説明" }] };
    const otherPreview = await previewDataOf(browser, other);
    await expectProblem(
      await commit(browser, other, otherPreview.validationHash, "same-restore-key"),
      409,
      "IDEMPOTENCY_KEY_REUSED",
    );
  });

  it("Idempotency-Keyがなければ 400 IDEMPOTENCY_KEY_REQUIRED とする", async () => {
    const { browser } = await signInAsNewUser();

    await expectProblem(
      await sendJson(browser, "POST", COMMIT_PATH, {
        formatVersion: 1,
        settings: {},
        validationHash: "0".repeat(64),
      }),
      400,
      "IDEMPOTENCY_KEY_REQUIRED",
    );
  });

  it("複製する他人のパッケージの子孫は読まず、確認のD1の呼び出し回数が階層の深さで増えない", async () => {
    const { browser } = await signInAsNewUser();
    const other = await insertUser();
    const publicSource = await insertEvaluationCriterion({ updatedByUserId: other });
    let deepest = await insertPointPackage(other, [
      { effectiveAt: 0, components: [{ type: "AXIS", id: publicSource, weight: 1 }] },
    ]);
    for (let depth = 0; depth < 10; depth += 1) {
      deepest = await insertPointPackage(other, [
        { effectiveAt: 0, components: [{ type: "PACKAGE", id: deepest, weight: 1 }] },
      ]);
    }
    const settingsOf = (id: string) => ({
      pointPackages: [
        {
          id,
          name: "複製",
          components: [{ type: "AXIS", evaluationCriterionId: publicSource, weight: 1 }],
        },
      ],
    });
    const pointsD1CallsOf = watchPointsD1Calls();
    // 認証が使い回すD1を、測る前の要求で現れさせる。
    await preview(browser, {});

    const deepCalls = await pointsD1CallsOf(() => preview(browser, settingsOf(deepest)));
    const missingCalls = await pointsD1CallsOf(() => preview(browser, settingsOf("missing")));

    expect(deepCalls).toEqual(missingCalls);
  });

  it("評価軸とパッケージ200件・交換倍率200件・10段の構成の確認と確定を、それぞれD1の呼び出し40回以下で終える", async () => {
    const { browser, userId } = await signInAsNewUser();
    const other = await insertUser();
    const publicSource = await insertEvaluationCriterion({ updatedByUserId: other });
    const grandchild = await insertPointPackage(other, [
      { effectiveAt: 0, components: [{ type: "AXIS", id: publicSource, weight: 1 }] },
    ]);
    const externalChild = await insertPointPackage(other, [
      { effectiveAt: 0, components: [{ type: "PACKAGE", id: grandchild, weight: 1 }] },
    ]);
    const existing = await createEvaluationCriterion(browser, { name: "既存の軸" });
    const criteria = [
      { id: existing, name: "更新する軸", description: "説明" },
      ...Array.from({ length: 99 }, (_, index) => ({
        id: `axis-${index}`,
        name: `軸${index}`,
        description: "説明",
        isPublic: index % 2 === 0,
      })),
    ];
    const packages = Array.from({ length: 100 }, (_, index) => ({
      id: `package-${index}`,
      name: `パッケージ${index}`,
      components: [
        { type: "AXIS", evaluationCriterionId: criteria[index]!.id, weight: 1 },
        // 割合の安全整数の範囲に収まるよう、ファイル内の子パッケージの鎖は10段ごとに外部の子パッケージから始める。
        index % 10 === 0
          ? { type: "PACKAGE", pointPackageId: externalChild, weight: 1 }
          : { type: "PACKAGE", pointPackageId: `package-${index - 1}`, weight: 1 },
      ],
    }));
    const settings = {
      evaluationCriteria: criteria,
      pointPackages: packages,
      exchangeRates: criteria.flatMap(({ id }) => [
        {
          sourceEvaluationCriterionId: publicSource,
          targetEvaluationCriterionId: id,
          multiplier: "1.5",
          status: "ACTIVE",
        },
        {
          sourceEvaluationCriterionId: id,
          targetEvaluationCriterionId: id === existing ? criteria[1]!.id : existing,
          multiplier: "2",
          status: "DISABLED",
        },
      ]),
      pointPackageRegistration: {
        enabled: true,
        distributionBasis: "PERCENT",
        distributionValue: "5",
        targets: [{ pointPackageId: "package-99", weight: 1 }],
      },
    };
    const pointsD1CallsOf = watchPointsD1Calls();
    // 認証が使い回すD1を、測る前の要求で現れさせる。
    await preview(browser, {});

    let validationHash = "";
    const previewCalls = await pointsD1CallsOf(async () => {
      const response = await preview(browser, settings);
      validationHash = (await response.clone().json<{ data: PreviewData }>()).data.validationHash;
      return response;
    });
    const commitCalls = await pointsD1CallsOf(() => commit(browser, settings, validationHash));

    expect(Math.max(...previewCalls)).toBeLessThanOrEqual(40);
    expect(Math.max(...commitCalls)).toBeLessThanOrEqual(40);
    const restored = await exportedSettingsOf(browser);
    expect(restored.evaluationCriteria).toHaveLength(100);
    expect(restored.pointPackages).toHaveLength(100);
    expect(restored.exchangeRates).toHaveLength(200);
    expect(await findAutoDistributionVersions(userId)).toHaveLength(1);
  });
});
