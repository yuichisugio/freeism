import { env } from "cloudflare:workers";
import { describe, expect, it } from "vite-plus/test";

import {
  insertActiveConnection,
  insertAccountsLink,
} from "../../test/support/accounts-connections";
import { insertAutoDistributionSetting } from "../../test/support/auto-distribution";
import {
  createEvaluationCriterion,
  insertAdminMember,
  insertEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { insertExchangeRate } from "../../test/support/exchange-rates";
import { createFakeAccounts } from "../../test/support/fake-accounts";
import { M1, M2, insertSetting } from "../../test/support/monthly-evaluation-settings";
import { insertNotification } from "../../test/support/notifications";
import {
  insertOAuthClient,
  insertOAuthConsent,
  obtainTokens,
  registerOAuthClient,
  TEST_REDIRECT_URI,
} from "../../test/support/oauth-clients";
import {
  signInAsAppAdmin,
  signInAsClosedUser,
  signInAsNewUser,
} from "../../test/support/oauth-login";
import {
  insertAmountVisibility,
  insertCorrectionTrigger,
  insertLedgerEntry,
  insertPointAccount,
} from "../../test/support/point-ledger";
import { insertPackageAdminMember, insertPointPackage } from "../../test/support/point-packages";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { insertUser, updateUserRow } from "../../test/support/user-rows";

const BASE_TIME = Date.UTC(2026, 10, 1);

/**
 * 本人のデータをJSONエクスポートで取得する。
 */
function exportData(browser: TestBrowser): Promise<Response> {
  return sendJson(browser, "QUERY", "/api/v1/me/data-export", {});
}

/**
 * エクスポートの本文の、確かめる区画。
 */
interface ExportDocument {
  formatVersion: number;
  exportedAt: string;
  settings: Record<string, unknown>;
  reference: Record<string, unknown> & {
    ledgerEntries: { occurredAt: string; changes: { firstLedgerEntryId: string }[] }[];
  };
}

/**
 * 本人のデータを取得し、200の本文を返す。
 */
async function exportedDocumentOf(browser: TestBrowser): Promise<ExportDocument> {
  const response = await exportData(browser);
  expect(response.status).toBe(200);
  return response.json<ExportDocument>();
}

/**
 * Problem Detailsの状態コードとコードを確かめる。
 */
async function expectProblem(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  expect(await response.json()).toMatchObject({ status, code });
}

/**
 * 本人へ確定時に受領した直接評価の初回行を、指定した件数だけ1つの文で入れ、IDを古い順に返す。
 * 続きの読み出しで確定日時が同じ実行単位を元取引のIDで分けることを確かめるため、確定日時は2件ずつ同じにし、`BASE_TIME`から1ミリ秒ずつずらす。
 */
async function insertReceivedEvaluations(
  userId: string,
  evaluationCriterionId: string,
  count: number,
): Promise<string[]> {
  const prefix = `bulk_${crypto.randomUUID()}_`;
  await env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1)
    INSERT INTO point_ledger_entry
      (id, entry_type, evaluation_criterion_id, delta_amount, affects_evaluation_total, evaluation_month,
       created_at, origin_ledger_entry_id, target_ledger_entry_id, user_id, received_at)
    SELECT ?2 || printf('%05d', i), 'DIRECT_EVALUATION', ?3, '1', 1, '2026-11',
      ?4 + (i + 1) / 2, ?2 || printf('%05d', i), ?2 || printf('%05d', i), ?5, ?4 + (i + 1) / 2
    FROM n`,
  )
    .bind(count, prefix, evaluationCriterionId, BASE_TIME, userId)
    .run();
  return Array.from(
    { length: count },
    (_, index) => `${prefix}${String(index + 1).padStart(5, "0")}`,
  );
}

// --------------------------------------------------

/**
 * 本人認証と退会済みの本人の拒否を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1medata-export
 */
describe("JSONエクスポートの認証", () => {
  it("未ログインは 401 AUTHENTICATION_REQUIRED で拒否する", async () => {
    await expectProblem(await exportData(createTestBrowser()), 401, "AUTHENTICATION_REQUIRED");
  });

  it("退会済みの本人は 403 ACCOUNT_CLOSED で拒否する", async () => {
    const { browser } = await signInAsClosedUser();

    await expectProblem(await exportData(browser), 403, "ACCOUNT_CLOSED");
  });
});

/**
 * 応答の形式と、設定のない本人の既定値を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1medata-export
 */
describe("JSONエクスポートの応答", () => {
  it("data・metaで包まず、2字下げに整形したJSONを application/json で返す", async () => {
    const { browser } = await signInAsNewUser();
    const startedAt = Date.now();

    const response = await exportData(browser);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("x-request-id")).not.toBeNull();
    const text = await response.text();
    const document = JSON.parse(text) as ExportDocument;
    expect(text).toBe(JSON.stringify(document, null, 2));
    expect(Object.keys(document)).toEqual(["formatVersion", "exportedAt", "settings", "reference"]);
    expect(document.formatVersion).toBe(1);
    expect(Date.parse(document.exportedAt)).toBeGreaterThanOrEqual(startedAt - 1_000);
    expect(Date.parse(document.exportedAt)).toBeLessThanOrEqual(Date.now());
  });

  it("設定のない本人は、初期のプロフィール・無効の登録・空の区画を返す", async () => {
    const { browser, userId } = await signInAsNewUser();

    const document = await exportedDocumentOf(browser);

    expect(document.settings).toEqual({
      profile: {
        isPublic: false,
        basicInfo: { isPublic: false, name: "仮ユーザー", description: "" },
        points: { isPublic: false },
        pointPackages: { isPublic: false },
        connections: { isPublic: false },
        history: { isPublic: false },
      },
      pointPackageRegistration: { enabled: false, targets: [] },
      evaluationCriteria: [],
      pointPackages: [],
      exchangeRates: [],
      oauthClients: [],
    });
    expect(document.reference).toEqual({
      user: { userId, pointsStatus: "ACTIVE", createdAt: expect.any(String) },
      pointAccounts: [],
      ledgerEntries: [],
      monthlyEvaluationSettings: [],
      notifications: [],
      adminMemberships: [],
      loginAccounts: [
        {
          id: expect.any(String),
          providerId: "google",
          accountId: expect.any(String),
          scopes: expect.any(Array),
          createdAt: expect.any(String),
          updatedAt: expect.any(String),
        },
      ],
      accountsLinks: [],
      oauthAuthorizations: [],
    });
  });

  it("セッション・ログイン手段のトークンを含めない", async () => {
    const { browser, userId } = await signInAsNewUser();
    const secrets = await env.DB.prepare(
      `SELECT access_token AS value FROM account WHERE user_id = ?1
      UNION ALL SELECT refresh_token FROM account WHERE user_id = ?1
      UNION ALL SELECT id_token FROM account WHERE user_id = ?1
      UNION ALL SELECT token FROM session WHERE user_id = ?1`,
    )
      .bind(userId)
      .all<{ value: string | null }>();
    const values = secrets.results.flatMap(({ value }) => (value === null ? [] : [value]));
    expect(values.length).toBeGreaterThan(0);

    const text = await (await exportData(browser)).text();

    for (const value of values) expect(text).not.toContain(value);
  });
});

/**
 * 復元できる設定の区画の対象と形を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
describe("復元できる設定", () => {
  it("本人が管理者の評価軸・パッケージを保存APIの形で含め、appAdminでも他人の対象を含めない", async () => {
    const { browser, userId } = await signInAsAppAdmin();
    const other = await insertUser();
    const ownCriterion = await createEvaluationCriterion(browser, {
      name: "自分の軸",
      relatedUrl: ["https://example.com/axis"],
      status: "ACTIVE",
      minimumUnit: "0.5",
    });
    const privateAxis = await insertEvaluationCriterion({
      updatedByUserId: other,
      name: "他人の非公開の軸",
      isPublic: false,
    });
    const childPackage = await insertPointPackage(other, [
      { effectiveAt: 0, components: [{ type: "AXIS", id: privateAxis, weight: 1 }] },
    ]);
    const ownPackage = await insertPointPackage(other, [
      { effectiveAt: 0, components: [{ type: "AXIS", id: ownCriterion, weight: 1 }] },
      {
        effectiveAt: 10,
        components: [
          { type: "AXIS", id: privateAxis, weight: 2 },
          { type: "PACKAGE", id: childPackage, weight: 1 },
        ],
      },
    ]);
    await insertPackageAdminMember(ownPackage, userId);
    const ownClient = await insertOAuthClient({ adminUserIds: [userId], name: "自分のアプリ" });
    await insertOAuthClient({ adminUserIds: [other], name: "他人のアプリ" });

    const document = await exportedDocumentOf(browser);

    expect(document.settings.evaluationCriteria).toEqual([
      {
        id: ownCriterion,
        version: 1,
        name: "自分の軸",
        description: "テスト用の説明",
        relatedUrl: ["https://example.com/axis"],
        status: "ACTIVE",
        isPublic: false,
        transferEnabled: true,
        exchangeEnabled: true,
        buyNowEnabled: true,
        autoDistributionMode: "OWN_SHARE",
        minimumUnit: "0.5",
      },
    ]);
    expect(document.settings.pointPackages).toEqual([
      {
        id: ownPackage,
        version: 1,
        name: "テストのパッケージ",
        description: null,
        relatedUrl: [],
        status: "ACTIVE",
        isPublic: true,
        components: [
          { type: "AXIS", evaluationCriterionId: privateAxis, weight: 2 },
          { type: "PACKAGE", pointPackageId: childPackage, weight: 1 },
        ],
      },
    ]);
    expect(document.reference.adminMemberships).toEqual([
      { targetType: "APP", targetId: null, name: null },
      { targetType: "EVALUATION_CRITERION", targetId: ownCriterion, name: "自分の軸" },
      { targetType: "POINT_PACKAGE", targetId: ownPackage, name: "テストのパッケージ" },
      { targetType: "OAUTH_CLIENT", targetId: ownClient, name: "自分のアプリ" },
    ]);
  });

  it("本人が管理者のOAuthクライアントを標準のクライアント情報の項目名でClient IDの順に含め、appAdminでも他人のクライアントを含めない", async () => {
    const { browser } = await signInAsAppAdmin();
    const described = await registerOAuthClient(browser, {
      name: "自分のアプリ",
      uri: "https://app.example.com",
      description: "アプリの説明",
      redirectUris: [TEST_REDIRECT_URI, "http://localhost:3000/callback"],
    });
    const minimal = await registerOAuthClient(browser, { name: "最小のアプリ" });
    await env.DB.prepare("UPDATE oauth_client SET disabled = 1 WHERE client_id = ?")
      .bind(minimal.clientId)
      .run();
    await insertOAuthClient({ adminUserIds: [await insertUser()], name: "他人のアプリ" });

    const document = await exportedDocumentOf(browser);

    const common = {
      token_endpoint_auth_method: "private_key_jwt",
      dpop_bound_access_tokens: true,
    };
    expect(document.settings.oauthClients).toEqual(
      [
        {
          client_id: described.clientId,
          client_name: "自分のアプリ",
          client_uri: "https://app.example.com",
          redirect_uris: [TEST_REDIRECT_URI, "http://localhost:3000/callback"],
          application_type: "native",
          jwks: { keys: [described.signingKey.publicJwk] },
          disabled: false,
          metadata: { description: "アプリの説明" },
          ...common,
        },
        {
          client_id: minimal.clientId,
          client_name: "最小のアプリ",
          redirect_uris: [TEST_REDIRECT_URI],
          application_type: "web",
          jwks: { keys: [minimal.signingKey.publicJwk] },
          disabled: true,
          metadata: { description: null },
          ...common,
        },
      ].sort((left, right) => (left.client_id < right.client_id ? -1 : 1)),
    );
  });

  it("交換倍率は、交換先を本人が管理し交換元を閲覧できる方向だけを含める", async () => {
    const { browser } = await signInAsNewUser();
    const other = await insertUser();
    const ownCriterion = await createEvaluationCriterion(browser);
    const publicSource = await insertEvaluationCriterion({ updatedByUserId: other });
    const privateSource = await insertEvaluationCriterion({
      updatedByUserId: other,
      isPublic: false,
    });
    await insertExchangeRate(publicSource, ownCriterion, { multiplier: "2.5", version: 3 });
    await insertExchangeRate(privateSource, ownCriterion);
    await insertExchangeRate(ownCriterion, publicSource);

    const document = await exportedDocumentOf(browser);

    expect(document.settings.exchangeRates).toEqual([
      {
        sourceEvaluationCriterionId: publicSource,
        targetEvaluationCriterionId: ownCriterion,
        multiplier: "2.5",
        status: "ACTIVE",
        version: 3,
      },
    ]);
  });

  it("プロフィール・金額の公開設定・公式パッケージの登録と、口座の残高・累計評価額を含める", async () => {
    const { browser, userId } = await signInAsNewUser();
    await updateUserRow(userId, {
      name: "本人",
      description: "説明",
      isProfilePublic: true,
      isHistoryPublic: true,
    });
    const axis = await insertEvaluationCriterion({ updatedByUserId: userId, name: "軸" });
    await insertPointAccount({
      userId,
      evaluationCriterionId: axis,
      balance: "10.5",
      evaluationTotal: "20",
    });
    await insertAmountVisibility({ userId, evaluationCriterionId: axis, isBalancePublic: true });
    const registered = await insertPointPackage(userId, [
      { effectiveAt: 0, components: [{ type: "AXIS", id: axis, weight: 1 }] },
    ]);
    await insertAutoDistributionSetting({
      userId,
      distributionValue: "10",
      targets: [{ pointPackageId: registered, weight: 3 }],
      effectiveAt: BASE_TIME,
    });

    const document = await exportedDocumentOf(browser);

    expect(document.settings.profile).toEqual({
      isPublic: true,
      basicInfo: { isPublic: false, name: "本人", description: "説明" },
      points: {
        isPublic: false,
        items: [
          { evaluationCriterionId: axis, isBalancePublic: true, isEvaluationTotalPublic: false },
        ],
      },
      pointPackages: { isPublic: false },
      connections: { isPublic: false },
      history: { isPublic: true },
    });
    expect(document.settings.pointPackageRegistration).toEqual({
      enabled: true,
      distributionBasis: "PERCENT",
      distributionValue: "10",
      targets: [{ pointPackageId: registered, weight: 3 }],
    });
    expect(document.reference.pointAccounts).toEqual([
      {
        evaluationCriterionId: axis,
        name: "軸",
        status: "ACTIVE",
        isBalancePublic: true,
        isEvaluationTotalPublic: false,
        balance: "10.5",
        evaluationTotal: "20",
        minimumUnit: "1",
        spendableBalance: "10",
      },
    ]);
  });
});

/**
 * 参照用データの区画の対象と形を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
describe("参照用データ", () => {
  it("月別設定は、本人が管理する軸の全月を新しい月から含め、非公開の代用元を隠す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const other = await insertUser();
    const target = await insertEvaluationCriterion({ updatedByUserId: userId, name: "付与先" });
    await insertAdminMember(target, userId);
    const source = await insertEvaluationCriterion({ updatedByUserId: other, name: "代用元" });
    const privateSource = await insertEvaluationCriterion({
      updatedByUserId: other,
      isPublic: false,
    });
    const othersTarget = await insertEvaluationCriterion({ updatedByUserId: other });
    await insertSetting(target, M1, userId, { mode: "DIRECT" });
    await insertSetting(target, M2, userId, {
      mode: "SUBSTITUTION",
      sourceId: source,
      coefficient: "0.5",
    });
    await insertSetting(target, "2026-10", userId, {
      mode: "SUBSTITUTION",
      sourceId: privateSource,
      coefficient: "2",
    });
    await insertSetting(othersTarget, M1, other, { mode: "DIRECT" });

    const document = await exportedDocumentOf(browser);

    expect(document.reference.monthlyEvaluationSettings).toEqual([
      {
        evaluationCriterionId: target,
        evaluationMonth: "2026-10",
        evaluationMode: "SUBSTITUTION",
        version: 1,
        coefficient: "2",
        source: { hidden: true },
      },
      {
        evaluationCriterionId: target,
        evaluationMonth: M2,
        evaluationMode: "SUBSTITUTION",
        version: 1,
        coefficient: "0.5",
        source: { hidden: false, evaluationCriterionId: source, name: "代用元" },
      },
      { evaluationCriterionId: target, evaluationMonth: M1, evaluationMode: "DIRECT", version: 1 },
    ]);
  });

  it("本人の受信通知を本文と既読状態とともに新しい順に含め、他人の通知を含めない", async () => {
    const { browser, userId } = await signInAsNewUser();
    const older = await insertNotification(userId, {
      notificationType: "ADMIN_ROLE_CHANGE",
      createdAt: 1_000,
      readAt: 2_000,
    });
    const newer = await insertNotification(userId, {
      notificationType: "ANNOUNCEMENT",
      content: { ja: { title: "件名", body: "本文" } },
      createdAt: 3_000,
    });
    await insertNotification(await insertUser(), { notificationType: "ADMIN_ROLE_CHANGE" });

    const document = await exportedDocumentOf(browser);

    expect(document.reference.notifications).toEqual([
      {
        notificationId: newer,
        notificationType: "ANNOUNCEMENT",
        title: { ja: "件名" },
        targets: [{ type: "EVALUATION_CRITERION", id: "ec_test", name: "テストの対象" }],
        detail: null,
        content: { ja: { title: "件名", body: "本文" } },
        readAt: null,
        createdAt: new Date(3_000).toISOString(),
      },
      expect.objectContaining({
        notificationId: older,
        readAt: new Date(2_000).toISOString(),
        content: null,
      }),
    ]);
  });

  it("Accounts連携を本人用の項目で含め、ログイン手段から除く", async () => {
    const { browser, userId } = await signInAsNewUser();
    const fake = createFakeAccounts(`https://${crypto.randomUUID()}.accounts.example.com`);
    const connectionId = await insertActiveConnection(fake);
    const link = await insertAccountsLink({
      userId,
      connectionId,
      accountsUserId: "accounts-user",
    });

    const document = await exportedDocumentOf(browser);

    expect(document.reference.accountsLinks).toEqual([
      {
        id: link,
        accountsOrigin: fake.origin,
        accountsServiceName: "テストのAccounts",
        accountsUserId: "accounts-user",
        accountsProfileUrl: `${fake.origin}/profiles/accounts-user`,
        provisionStatus: null,
        externalAccounts: null,
        externalAccountsFetchedAt: null,
      },
    ]);
    expect(document.reference.loginAccounts).toEqual([
      expect.objectContaining({ providerId: "google" }),
    ]);
  });

  it("外部アプリへの本人の同意を標準の同意の一覧と同じ項目で含め、Tokenと他人の同意を含めない", async () => {
    const { browser: owner, userId: ownerId } = await signInAsNewUser();
    const client = await registerOAuthClient(owner);
    const { browser } = await signInAsNewUser();
    const tokens = await obtainTokens(browser, client, "openid offline_access points:read");
    await insertOAuthConsent(client.clientId, ownerId);
    const standardConsents = await (await browser.fetch("/api/auth/oauth2/get-consents")).json();

    const response = await exportData(browser);

    const text = await response.text();
    const document = JSON.parse(text) as ExportDocument;
    expect(document.reference.oauthAuthorizations).toEqual(standardConsents);
    expect(document.reference.oauthAuthorizations).toEqual([
      expect.objectContaining({
        clientId: client.clientId,
        scopes: expect.arrayContaining(["openid", "offline_access", "points:read"]),
      }),
    ]);
    for (const token of [tokens.access_token, tokens.refresh_token!]) {
      expect(text).not.toContain(token);
    }
  });

  it("本人に反映済みの履歴を履歴APIの本人の形で含め、未受領と他人の履歴を含めない", async () => {
    const { browser, userId } = await signInAsNewUser();
    const axis = await insertEvaluationCriterion({ updatedByUserId: userId, name: "軸" });
    const received = await insertLedgerEntry({
      userId,
      evaluationCriterionId: axis,
      deltaAmount: "5",
      evaluationMonth: "2026-10",
      createdAt: BASE_TIME,
      receivedAt: BASE_TIME + 1,
    });
    await insertLedgerEntry({
      userId,
      evaluationCriterionId: axis,
      deltaAmount: "-2",
      createdAt: BASE_TIME + 10,
      isCorrection: true,
      correctionTriggerId: await insertCorrectionTrigger({
        evaluationCriterionId: axis,
        referenceAt: BASE_TIME + 10,
      }),
      originLedgerEntryId: received,
      targetLedgerEntryId: received,
      previousLedgerEntryId: received,
    });
    await insertLedgerEntry({ userId, evaluationCriterionId: axis, deltaAmount: "7" });
    await insertLedgerEntry({
      userId: await insertUser(),
      evaluationCriterionId: axis,
      deltaAmount: "9",
      receivedAt: BASE_TIME,
    });

    const document = await exportedDocumentOf(browser);

    expect(document.reference.ledgerEntries).toEqual([
      {
        kind: "DIRECT_EVALUATION",
        isCorrection: true,
        occurredAt: new Date(BASE_TIME + 10).toISOString(),
        evaluationMonth: expect.any(String),
        evaluationAt: null,
        changes: [
          {
            evaluationCriterionId: axis,
            name: "軸",
            deltaAmount: "-2",
            firstLedgerEntryId: received,
            previousAmount: "5",
            currentAmount: "3",
            receivedAt: new Date(BASE_TIME + 1).toISOString(),
          },
        ],
      },
      {
        kind: "DIRECT_EVALUATION",
        isCorrection: false,
        occurredAt: new Date(BASE_TIME).toISOString(),
        evaluationMonth: "2026-10",
        evaluationAt: null,
        changes: [
          {
            evaluationCriterionId: axis,
            name: "軸",
            deltaAmount: "5",
            firstLedgerEntryId: received,
            receivedAt: new Date(BASE_TIME + 1).toISOString(),
          },
        ],
      },
    ]);
  });

  it("履歴が1,000件を超えても、全件を新しい順に重複なく含める", async () => {
    const { browser, userId } = await signInAsNewUser();
    const axis = await insertEvaluationCriterion({ updatedByUserId: userId });
    const ids = await insertReceivedEvaluations(userId, axis, 2_001);

    const document = await exportedDocumentOf(browser);

    expect(
      document.reference.ledgerEntries.map(({ changes }) => changes[0]!.firstLedgerEntryId),
    ).toEqual(ids.toReversed());
  });
});

/**
 * JSON全体の容量の上限を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1medata-export
 */
describe("JSONエクスポートの容量", () => {
  it("整形後のJSONが5MiBを超えると、JSONを返さず 422 DATA_EXPORT_TOO_LARGE とする", async () => {
    const { browser, userId } = await signInAsNewUser();
    for (let index = 0; index < 6; index += 1) {
      await insertNotification(userId, {
        notificationType: "ANNOUNCEMENT",
        content: { ja: { title: "件名", body: "a".repeat(900_000) } },
      });
    }

    await expectProblem(await exportData(browser), 422, "DATA_EXPORT_TOO_LARGE");
  });
});
