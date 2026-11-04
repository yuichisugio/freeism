import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

import { putAutoDistributionSetting } from "../../test/support/auto-distribution";
import { createEvaluationCriterion, sendJson } from "../../test/support/evaluation-criteria";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import { axisOf, createPointPackage } from "../../test/support/point-packages";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import {
  insertPublicUser,
  insertUser,
  updateUserRow,
  type UserRowState,
} from "../../test/support/user-rows";

/**
 * 利用者の詳細を、本文`{}`のQUERYで取得する。
 */
function queryUser(browser: TestBrowser, userId: string) {
  return browser.fetch(`/api/v1/users/${userId}`, {
    method: "QUERY",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}

/**
 * 利用者のプロフィールの設定を、PATCHで保存する。
 */
function patchUser(browser: TestBrowser, userId: string, body: unknown) {
  return browser.fetch(`/api/v1/users/${userId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/**
 * 初回登録した本人が取得する、本人用の応答。
 * ポイント一覧・公式パッケージ・連携情報は、まだ項目を持たない。
 */
function initialOwnerProfile(userId: string) {
  return {
    id: userId,
    isPublic: false,
    basicInfo: { isPublic: false, name: "仮ユーザー", description: "" },
    points: { isPublic: false, items: [] },
    pointPackages: {
      isPublic: false,
      autoDistributionEnabled: null,
      distributionBasis: null,
      distributionValue: null,
      effectiveAt: null,
      items: [],
    },
    connections: { isPublic: false, items: [] },
    history: { isPublic: false },
  };
}

/**
 * 利用者の詳細の取得で、公開・非公開の組み合わせと、本人・他人の違いを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 */
describe("利用者の詳細の取得", () => {
  it("本人は、非公開のプロフィールでも、公開設定によらず全区画を取得できる", async () => {
    const { browser, userId } = await signInAsNewUser();

    const response = await queryUser(browser, userId);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: initialOwnerProfile(userId),
      meta: { requestId: expect.stringMatching(/^req_/) },
    });
  });

  it.each([
    [
      "基本情報・公式パッケージ・履歴だけを公開",
      {
        isBasicInfoPublic: true,
        isPointPackagesPublic: true,
        isHistoryPublic: true,
      },
      {
        basicInfo: { isPublic: true, name: "公開する名前", description: "公開する説明" },
        points: { isPublic: false },
        pointPackages: {
          isPublic: true,
          autoDistributionEnabled: null,
          distributionBasis: null,
          distributionValue: null,
          effectiveAt: null,
          items: [],
        },
        connections: { isPublic: false },
        history: { isPublic: true },
      },
    ],
    [
      "基本情報を非公開にし、ポイント一覧と連携情報を公開",
      { isPointListPublic: true, isConnectionsPublic: true },
      {
        basicInfo: { isPublic: false },
        points: { isPublic: true, items: [] },
        pointPackages: { isPublic: false },
        connections: { isPublic: true, items: [] },
        history: { isPublic: false },
      },
    ],
  ] satisfies [string, UserRowState, object][])(
    "公開プロフィールの公開取得は、公開区画の内容と、非公開区画のisPublicだけを返す（%s）",
    async (_, settings, sections) => {
      const userId = await insertUser({
        name: "公開する名前",
        description: "公開する説明",
        isProfilePublic: true,
        ...settings,
      });

      const response = await queryUser(createTestBrowser(), userId);

      expect(response.status).toBe(200);
      expect((await response.json<{ data: unknown }>()).data).toEqual({
        id: userId,
        isPublic: true,
        ...sections,
      });
    },
  );

  it("ログイン中の他人とappAdminには、未ログインと同じ公開の範囲だけを返す", async () => {
    const userId = await insertPublicUser({ name: "公開する名前" });
    const publicView = await (
      await queryUser(createTestBrowser(), userId)
    ).json<{
      data: unknown;
    }>();

    for (const { browser } of [await signInAsNewUser(), await signInAsAppAdmin()]) {
      const response = await queryUser(browser, userId);

      expect(response.status).toBe(200);
      expect((await response.json<{ data: unknown }>()).data).toEqual(publicView.data);
    }
  });

  it.each([
    ["非公開のプロフィールを未ログインで取得", {}, () => createTestBrowser()],
    ["非公開のプロフィールを他人が取得", {}, async () => (await signInAsNewUser()).browser],
    ["非公開のプロフィールをappAdminが取得", {}, async () => (await signInAsAppAdmin()).browser],
    [
      "退会済みの利用者を取得",
      { pointsStatus: "CLOSED", isProfilePublic: true, isBasicInfoPublic: true },
      () => createTestBrowser(),
    ],
  ] satisfies [string, UserRowState, () => TestBrowser | Promise<TestBrowser>][])(
    "%sすると、404 RESOURCE_NOT_FOUND を返す",
    async (_, state, openBrowser) => {
      const userId = await insertUser(state);

      const response = await queryUser(await openBrowser(), userId);

      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    },
  );

  it("存在しない利用者は、404 RESOURCE_NOT_FOUND を返す", async () => {
    const response = await queryUser(createTestBrowser(), "missing-user-id");

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
  });
});

/**
 * 公式パッケージの区画で、登録の表示順と、閲覧できない非公開パッケージの匿名表示を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 */
describe("公式パッケージの区画", () => {
  it("最新の設定の登録を表示順に返し、閲覧できない非公開パッケージは一覧の位置の匿名名で返し、IDは本人にだけ返す", async () => {
    const packageAdmin = await signInAsNewUser();
    const axis = await createEvaluationCriterion(packageAdmin.browser);
    const publicPackage = await createPointPackage(packageAdmin.browser, [axisOf(axis)], {
      name: "公開のパッケージ",
      isPublic: true,
    });
    const hiddenPackage = await createPointPackage(packageAdmin.browser, [axisOf(axis)], {
      name: "非公開にするパッケージ",
      isPublic: true,
    });
    const owner = await signInAsNewUser();
    await updateUserRow(owner.userId, { isProfilePublic: true, isPointPackagesPublic: true });
    const saved = await putAutoDistributionSetting(owner.browser, {
      enabled: true,
      distributionBasis: "FIXED_AMOUNT",
      distributionValue: "5.5",
      targets: [
        { pointPackageId: publicPackage, weight: 2 },
        { pointPackageId: hiddenPackage, weight: 4 },
      ],
    });
    const { effectiveAt } = (await saved.json<{ data: { effectiveAt: string } }>()).data;
    await sendJson(packageAdmin.browser, "PATCH", `/api/v1/point-packages/${hiddenPackage}`, {
      expectedVersion: 1,
      isPublic: false,
    });
    const section = (items: object[]) => ({
      isPublic: true,
      autoDistributionEnabled: true,
      distributionBasis: "FIXED_AMOUNT",
      distributionValue: "5.5",
      effectiveAt,
      items,
    });
    const publicItem = {
      pointPackageId: publicPackage,
      anonymized: false,
      name: "公開のパッケージ",
      weight: 1,
    };
    const pointPackagesOf = async (browser: TestBrowser) =>
      (await (await queryUser(browser, owner.userId)).json<{ data: { pointPackages: unknown } }>())
        .data.pointPackages;

    expect(await pointPackagesOf(owner.browser)).toEqual(
      section([
        publicItem,
        { pointPackageId: hiddenPackage, anonymized: true, name: "匿名Bのパッケージ", weight: 2 },
      ]),
    );
    expect(await pointPackagesOf(createTestBrowser())).toEqual(
      section([
        publicItem,
        { pointPackageId: null, anonymized: true, name: "匿名Bのパッケージ", weight: 2 },
      ]),
    );
    for (const { browser } of [packageAdmin, await signInAsAppAdmin()]) {
      expect(await pointPackagesOf(browser)).toEqual(
        section([
          publicItem,
          {
            pointPackageId: hiddenPackage,
            anonymized: false,
            name: "非公開にするパッケージ",
            weight: 2,
          },
        ]),
      );
    }
  });
});

/**
 * 本人のプロフィールの設定で、部分更新・入力の検証・他人の指定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人のプロフィール設定api
 */
describe("本人のプロフィールの設定", () => {
  it("送った項目だけを上書きし、保存後の本人用の応答を返す", async () => {
    const { browser, userId } = await signInAsNewUser();

    const first = await patchUser(browser, userId, {
      isPublic: true,
      basicInfo: { name: "新しい名前" },
      history: { isPublic: true },
    });
    const second = await patchUser(browser, userId, {
      basicInfo: { isPublic: true, description: "新しい説明" },
    });

    expect(first.status).toBe(200);
    const initial = initialOwnerProfile(userId);
    expect((await first.json<{ data: unknown }>()).data).toEqual({
      ...initial,
      isPublic: true,
      basicInfo: { ...initial.basicInfo, name: "新しい名前" },
      history: { isPublic: true },
    });
    expect(second.status).toBe(200);
    expect((await second.json<{ data: unknown }>()).data).toEqual({
      ...initial,
      isPublic: true,
      basicInfo: { isPublic: true, name: "新しい名前", description: "新しい説明" },
      history: { isPublic: true },
    });
    const publicView = await queryUser(createTestBrowser(), userId);
    expect((await publicView.json<{ data: unknown }>()).data).toMatchObject({
      isPublic: true,
      basicInfo: { isPublic: true, name: "新しい名前", description: "新しい説明" },
      points: { isPublic: false },
    });
  });

  it("表示名と説明はNFCへ正規化し、上限をUnicodeのコードポイント数で数える", async () => {
    const { browser, userId } = await signInAsNewUser();

    const response = await patchUser(browser, userId, {
      basicInfo: { name: `${"😀".repeat(99)}が`, description: "😀".repeat(500) },
    });

    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toMatchObject({
      basicInfo: { name: `${"😀".repeat(99)}が`, description: "😀".repeat(500) },
    });
  });

  it.each([
    ["項目が1つもない", {}],
    ["nullの値", { isPublic: null }],
    ["項目のない区画", { history: {} }],
    ["真偽値でない公開設定", { connections: { isPublic: "true" } }],
    ["空の表示名", { basicInfo: { name: "" } }],
    ["101文字の表示名", { basicInfo: { name: "a".repeat(101) } }],
    ["501文字の説明", { basicInfo: { description: "a".repeat(501) } }],
    ["空の評価軸の一覧", { points: { items: [] } }],
    [
      "101件の評価軸",
      {
        points: {
          items: Array.from({ length: 101 }, (_, index) => ({
            evaluationCriterionId: `criterion-${index}`,
            isBalancePublic: true,
          })),
        },
      },
    ],
    [
      "重複した評価軸",
      {
        points: {
          items: [
            { evaluationCriterionId: "criterion-1", isBalancePublic: true },
            { evaluationCriterionId: "criterion-1", isEvaluationTotalPublic: true },
          ],
        },
      },
    ],
    ["公開設定のない評価軸", { points: { items: [{ evaluationCriterionId: "criterion-1" }] } }],
  ])("%sは、422 VALIDATION_FAILED で拒否する", async (_, body) => {
    const { browser, userId } = await signInAsNewUser();

    const response = await patchUser(browser, userId, body);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("本人がポイントを持たない評価軸を指定すると、404 RESOURCE_NOT_FOUND を返し、ほかの項目も保存しない", async () => {
    const { browser, userId } = await signInAsNewUser();

    const response = await patchUser(browser, userId, {
      isPublic: true,
      points: { items: [{ evaluationCriterionId: "criterion-1", isBalancePublic: true }] },
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    const ownerView = await queryUser(browser, userId);
    expect((await ownerView.json<{ data: unknown }>()).data).toEqual(initialOwnerProfile(userId));
  });

  it.each([
    ["公開プロフィールの他人", { isProfilePublic: true }, 403, "PERMISSION_DENIED"],
    ["非公開プロフィールの他人", {}, 404, "RESOURCE_NOT_FOUND"],
    [
      "退会済みの他人",
      { pointsStatus: "CLOSED", isProfilePublic: true },
      404,
      "RESOURCE_NOT_FOUND",
    ],
  ] satisfies [string, UserRowState, number, string][])(
    "%sのuserIdを指定すると拒否し、その人の設定を変えない",
    async (_, state, status, code) => {
      const { browser } = await signInAsNewUser();
      const targetId = await insertUser({ name: "他人の名前", ...state });

      const response = await patchUser(browser, targetId, { basicInfo: { name: "書き換え" } });

      expect(response.status).toBe(status);
      expect(await response.json()).toMatchObject({ code });
      const name = await env.DB.prepare("SELECT name FROM user WHERE id = ?")
        .bind(targetId)
        .first<string>("name");
      expect(name).toBe("他人の名前");
    },
  );

  it("存在しないuserIdを指定すると、404 RESOURCE_NOT_FOUND を返す", async () => {
    const { browser } = await signInAsNewUser();

    const response = await patchUser(browser, "missing-user-id", { isPublic: true });

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
  });

  it("未ログインの更新は、401 AUTHENTICATION_REQUIRED を返す", async () => {
    const userId = await insertPublicUser();

    const response = await patchUser(createTestBrowser(), userId, { isPublic: false });

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
  });
});
