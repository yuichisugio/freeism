import { env } from "cloudflare:workers";
import * as v from "valibot";
import { describe, expect, it } from "vite-plus/test";

import { userProfileBodySchema } from "../../../shared/contracts/user-profile";
import {
  insertAccountsLink,
  insertActiveConnection,
} from "../../test/support/accounts-connections";
import { putAutoDistributionSetting } from "../../test/support/auto-distribution";
import {
  createEvaluationCriterion,
  insertEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { createFakeAccounts } from "../../test/support/fake-accounts";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import { insertAmountVisibility, insertPointAccount } from "../../test/support/point-ledger";
import { axisOf, createPointPackage } from "../../test/support/point-packages";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import {
  insertPublicUser,
  insertUser,
  updateUserRow,
  type UserRowState,
} from "../../test/support/user-rows";

/**
 * 成功の応答の本文を、`shared/contracts`の利用者の詳細の本文の定義で検査して、応答を返す。
 * 画面とOpenAPIが使う定義と、実際の応答の形のずれを見つける。
 */
async function checkedAgainstContract(response: Response): Promise<Response> {
  if (response.ok) v.parse(userProfileBodySchema, await response.clone().json());
  return response;
}

/**
 * 利用者の詳細を、本文`{}`のQUERYで取得する。
 */
async function queryUser(browser: TestBrowser, userId: string) {
  return checkedAgainstContract(
    await browser.fetch(`/api/v1/users/${userId}`, {
      method: "QUERY",
      headers: { "content-type": "application/json" },
      body: "{}",
    }),
  );
}

/**
 * 利用者のプロフィールの設定を、PATCHで保存する。
 */
async function patchUser(browser: TestBrowser, userId: string, body: unknown) {
  return checkedAgainstContract(
    await browser.fetch(`/api/v1/users/${userId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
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
 * 利用者の詳細のポイント一覧を取り出す。
 */
async function pointsSectionOf(browser: TestBrowser, userId: string) {
  const response = await queryUser(browser, userId);
  return (await response.json<{ data: { points: unknown } }>()).data.points;
}

/**
 * ポイント一覧の区画で、本人と他人に返す評価軸・金額の違いを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開する情報と画面の構成
 */
describe("ポイント一覧の区画", () => {
  it("本人には、非公開・停止中の軸と0・負の額を含む全口座を評価軸ID昇順で返し、使える額を最新の最小単位で求める", async () => {
    const { browser, userId } = await signInAsNewUser();
    const prefix = `criterion_${crypto.randomUUID()}`;
    const stopped = await insertEvaluationCriterion({
      id: `${prefix}-2`,
      name: "停止中の非公開の軸",
      status: "INACTIVE",
      isPublic: false,
      updatedByUserId: userId,
    });
    const unitChanged = await insertEvaluationCriterion({
      id: `${prefix}-1`,
      name: "単位を変えた軸",
      minimumUnits: ["0.01", "0.1"],
      updatedByUserId: userId,
    });
    await insertPointAccount({
      userId,
      evaluationCriterionId: stopped,
      balance: "-1.23",
      evaluationTotal: "0",
    });
    await insertPointAccount({
      userId,
      evaluationCriterionId: unitChanged,
      balance: "1.23",
      evaluationTotal: "5",
    });
    await insertAmountVisibility({
      userId,
      evaluationCriterionId: unitChanged,
      isBalancePublic: true,
    });

    expect(await pointsSectionOf(browser, userId)).toEqual({
      isPublic: false,
      items: [
        {
          evaluationCriterionId: unitChanged,
          name: "単位を変えた軸",
          status: "ACTIVE",
          isBalancePublic: true,
          isEvaluationTotalPublic: false,
          balance: "1.23",
          evaluationTotal: "5",
          minimumUnit: "0.1",
          spendableBalance: "1.2",
        },
        {
          evaluationCriterionId: stopped,
          name: "停止中の非公開の軸",
          status: "INACTIVE",
          isBalancePublic: false,
          isEvaluationTotalPublic: false,
          balance: "-1.23",
          evaluationTotal: "0",
          minimumUnit: "1",
          spendableBalance: "0",
        },
      ],
    });
  });

  it("他人には、公開の評価軸で金額のどちらかを公開した軸だけを返し、非公開の金額と、残高を返さない軸の使える額を省く", async () => {
    const userId = await insertUser({ isProfilePublic: true, isPointListPublic: true });
    const prefix = `criterion_${crypto.randomUUID()}`;
    const axisWith = async (
      suffix: string,
      settings: { isPublic?: boolean; status?: "ACTIVE" | "INACTIVE" },
      visibility: { isBalancePublic?: boolean; isEvaluationTotalPublic?: boolean } | null,
    ) => {
      const id = await insertEvaluationCriterion({
        id: `${prefix}-${suffix}`,
        name: `軸${suffix}`,
        updatedByUserId: userId,
        ...settings,
      });
      await insertPointAccount({
        userId,
        evaluationCriterionId: id,
        balance: "-2",
        evaluationTotal: "0",
      });
      if (visibility !== null) {
        await insertAmountVisibility({ userId, evaluationCriterionId: id, ...visibility });
      }
      return id;
    };
    const balanceOnly = await axisWith("1", {}, { isBalancePublic: true });
    const totalOnly = await axisWith("2", {}, { isEvaluationTotalPublic: true });
    await axisWith("3", {}, {});
    await axisWith("4", {}, null);
    await axisWith(
      "5",
      { isPublic: false },
      { isBalancePublic: true, isEvaluationTotalPublic: true },
    );
    const stopped = await axisWith(
      "6",
      { status: "INACTIVE" },
      { isBalancePublic: true, isEvaluationTotalPublic: true },
    );

    expect(await pointsSectionOf(createTestBrowser(), userId)).toEqual({
      isPublic: true,
      items: [
        {
          evaluationCriterionId: balanceOnly,
          name: "軸1",
          status: "ACTIVE",
          isBalancePublic: true,
          isEvaluationTotalPublic: false,
          balance: "-2",
          minimumUnit: "1",
          spendableBalance: "0",
        },
        {
          evaluationCriterionId: totalOnly,
          name: "軸2",
          status: "ACTIVE",
          isBalancePublic: false,
          isEvaluationTotalPublic: true,
          evaluationTotal: "0",
          minimumUnit: "1",
        },
        {
          evaluationCriterionId: stopped,
          name: "軸6",
          status: "INACTIVE",
          isBalancePublic: true,
          isEvaluationTotalPublic: true,
          balance: "-2",
          evaluationTotal: "0",
          minimumUnit: "1",
          spendableBalance: "0",
        },
      ],
    });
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
 * Accountsから取得して保存した外部アカウントの例。
 * 公開の形に含めない、直近の検証日時・結果・証拠URLと証明ごとの識別子を持つ。
 */
const STORED_EXTERNAL_ACCOUNT = {
  service: "github",
  displayName: "Alice",
  identifiers: [{ type: "url", url: "https://github.com/alice" }],
  linkedAt: "2026-09-01T00:00:00Z",
  verificationStatus: "verified",
  verifications: [
    {
      method: "bidirectional_link",
      identifiers: [{ type: "url", url: "https://github.com/alice" }],
      verifiedAt: "2026-09-02T00:00:00Z",
      checkedAt: "2026-09-03T00:00:00Z",
      result: "verified",
      evidenceUrl: "https://github.com/alice",
    },
  ],
};

/**
 * 公開の形にした`STORED_EXTERNAL_ACCOUNT`。
 */
const EXTERNAL_ACCOUNT_VIEW = {
  service: "github",
  displayName: "Alice",
  identifiers: [{ type: "url", url: "https://github.com/alice" }],
  linkedAt: "2026-09-01T00:00:00Z",
  verificationStatus: "verified",
  verifications: [{ method: "bidirectional_link", verifiedAt: "2026-09-02T00:00:00Z" }],
};

/**
 * 連携情報の区画で、本人と他人に返す連携・項目の違いを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携情報の更新と公開
 */
describe("連携情報の区画", () => {
  /**
   * 未取得・情報提供なし・提供中の連携を、作成日時が順と異なるように入れる。
   * 他人の連携も入れ、本人の区画に含めないことを確かめる。
   */
  async function insertLinks(userId: string) {
    const fake = createFakeAccounts(`https://${crypto.randomUUID()}.accounts.example.com`);
    const connectionId = await insertActiveConnection(fake);
    const base = { userId, connectionId };
    const provided = await insertAccountsLink({
      ...base,
      accountsUserId: "provided-user",
      createdAt: 2,
      externalAccounts: [STORED_EXTERNAL_ACCOUNT],
      externalAccountsFetchedAt: Date.UTC(2026, 9, 1),
    });
    const notProvided = await insertAccountsLink({
      ...base,
      accountsUserId: "not-provided-user",
      createdAt: 1,
      externalAccounts: [],
      externalAccountsFetchedAt: Date.UTC(2026, 9, 2),
    });
    const unfetched = await insertAccountsLink({
      ...base,
      accountsUserId: "unfetched-user",
      createdAt: 3,
    });
    await insertAccountsLink({
      userId: await insertUser(),
      connectionId,
      accountsUserId: "others-user",
      externalAccounts: [STORED_EXTERNAL_ACCOUNT],
    });
    const common = { accountsOrigin: fake.origin, accountsServiceName: "テストのAccounts" };
    return { fake, provided, notProvided, unfetched, common };
  }

  it("本人には、ログイン用のアカウントを除く全連携を作成順に、連携ID・情報提供状態・取得日時とともに返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const { fake, provided, notProvided, unfetched, common } = await insertLinks(userId);

    const response = await queryUser(browser, userId);

    expect(response.status).toBe(200);
    expect((await response.json<{ data: { connections: unknown } }>()).data.connections).toEqual({
      isPublic: false,
      items: [
        {
          ...common,
          id: notProvided,
          accountsUserId: "not-provided-user",
          accountsProfileUrl: `${fake.origin}/profiles/not-provided-user`,
          provisionStatus: "NOT_PROVIDED",
          externalAccounts: [],
          externalAccountsFetchedAt: "2026-10-02T00:00:00.000Z",
        },
        {
          ...common,
          id: provided,
          accountsUserId: "provided-user",
          accountsProfileUrl: `${fake.origin}/profiles/provided-user`,
          provisionStatus: "PROVIDED",
          externalAccounts: [EXTERNAL_ACCOUNT_VIEW],
          externalAccountsFetchedAt: "2026-10-01T00:00:00.000Z",
        },
        {
          ...common,
          id: unfetched,
          accountsUserId: "unfetched-user",
          accountsProfileUrl: `${fake.origin}/profiles/unfetched-user`,
          provisionStatus: null,
          externalAccounts: null,
          externalAccountsFetchedAt: null,
        },
      ],
    });
  });

  it("他人には、連携情報を公開していれば提供中の連携だけを、本人用の項目を除いて返す", async () => {
    const userId = await insertPublicUser({ isConnectionsPublic: true });
    const { fake, common } = await insertLinks(userId);

    const response = await queryUser(createTestBrowser(), userId);

    expect(response.status).toBe(200);
    expect((await response.json<{ data: { connections: unknown } }>()).data.connections).toEqual({
      isPublic: true,
      items: [
        {
          ...common,
          accountsUserId: "provided-user",
          accountsProfileUrl: `${fake.origin}/profiles/provided-user`,
          externalAccounts: [EXTERNAL_ACCOUNT_VIEW],
        },
      ],
    });
  });

  it("他人には、連携情報を公開していなければisPublicだけを返す", async () => {
    const userId = await insertPublicUser();
    await insertLinks(userId);

    const response = await queryUser(createTestBrowser(), userId);

    expect((await response.json<{ data: { connections: unknown } }>()).data.connections).toEqual({
      isPublic: false,
    });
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
    [
      "空の評価軸のID",
      { points: { items: [{ evaluationCriterionId: "", isBalancePublic: true }] } },
    ],
    [
      "65文字の評価軸のID",
      { points: { items: [{ evaluationCriterionId: "a".repeat(65), isBalancePublic: true }] } },
    ],
  ])("%sは、422 VALIDATION_FAILED で拒否する", async (_, body) => {
    const { browser, userId } = await signInAsNewUser();

    const response = await patchUser(browser, userId, body);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("評価軸の金額の公開設定だけを送ると、送った公開設定だけを上書きし、ほかの設定を保つ", async () => {
    const { browser, userId } = await signInAsNewUser();
    const prefix = `criterion_${crypto.randomUUID()}`;
    const saved = await insertEvaluationCriterion({ id: `${prefix}-1`, updatedByUserId: userId });
    const fresh = await insertEvaluationCriterion({ id: `${prefix}-2`, updatedByUserId: userId });
    for (const evaluationCriterionId of [saved, fresh]) {
      await insertPointAccount({ userId, evaluationCriterionId, balance: "3" });
    }
    await insertAmountVisibility({
      userId,
      evaluationCriterionId: saved,
      isBalancePublic: true,
      isEvaluationTotalPublic: true,
    });

    const response = await patchUser(browser, userId, {
      points: {
        items: [
          { evaluationCriterionId: saved, isBalancePublic: false },
          { evaluationCriterionId: fresh, isEvaluationTotalPublic: true },
        ],
      },
    });

    expect(response.status).toBe(200);
    const { data } = await response.json<{
      data: { isPublic: boolean; basicInfo: unknown; points: { items: object[] } };
    }>();
    const initial = initialOwnerProfile(userId);
    expect(data.isPublic).toBe(false);
    expect(data.basicInfo).toEqual(initial.basicInfo);
    expect(data.points.items).toEqual([
      expect.objectContaining({
        evaluationCriterionId: saved,
        isBalancePublic: false,
        isEvaluationTotalPublic: true,
      }),
      expect.objectContaining({
        evaluationCriterionId: fresh,
        isBalancePublic: false,
        isEvaluationTotalPublic: true,
      }),
    ]);
  });

  it("本人がポイントを持たない評価軸を指定すると、404 RESOURCE_NOT_FOUND を返し、ほかの項目も保存しない", async () => {
    const { browser, userId } = await signInAsNewUser();
    const other = await insertUser();
    const held = await insertEvaluationCriterion({ updatedByUserId: userId });
    const notHeld = await insertEvaluationCriterion({ updatedByUserId: userId });
    await insertPointAccount({ userId, evaluationCriterionId: held });
    await insertPointAccount({ userId: other, evaluationCriterionId: notHeld });

    const response = await patchUser(browser, userId, {
      isPublic: true,
      points: {
        items: [
          { evaluationCriterionId: held, isBalancePublic: true },
          { evaluationCriterionId: notHeld, isBalancePublic: true },
        ],
      },
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    const ownerView = await queryUser(browser, userId);
    expect((await ownerView.json<{ data: { isPublic: boolean } }>()).data.isPublic).toBe(false);
    const visibilities = await env.DB.prepare(
      "SELECT count(*) AS count FROM point_amount_visibility WHERE user_id = ?",
    )
      .bind(userId)
      .first<number>("count");
    expect(visibilities).toBe(0);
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
