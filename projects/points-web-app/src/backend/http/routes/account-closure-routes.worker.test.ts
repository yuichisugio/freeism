import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { insertAccountsLink } from "../../test/support/accounts-connections";
import {
  findAutoDistributionVersions,
  putAutoDistributionSetting,
} from "../../test/support/auto-distribution";
import {
  adminUserIdsOf,
  createEvaluationCriterion,
  insertAdminMember,
  insertEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { notificationsOf } from "../../test/support/notifications";
import {
  insertOAuthClient,
  obtainTokens,
  registerOAuthClient,
} from "../../test/support/oauth-clients";
import {
  findLoginOwnerId,
  googleLogin,
  signInAsAppAdmin,
  signInAsClosedUser,
  signInAsNewUser,
  signInWith,
} from "../../test/support/oauth-login";
import { insertAmountVisibility, insertPointAccount } from "../../test/support/point-ledger";
import {
  axisOf,
  createPointPackage,
  insertPackageAdminMember,
  packageOrganizationIdOf,
} from "../../test/support/point-packages";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import {
  insertUser,
  removeAllAppAdmins,
  updateUserRow,
  type UserRowState,
} from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 本文`{}`のJSONを、指定したメソッドで送る。
 */
function sendEmptyJson(browser: TestBrowser, method: "QUERY" | "POST", path: string) {
  return browser.fetch(path, {
    method,
    headers: { "content-type": "application/json" },
    body: "{}",
  });
}

/**
 * 本人のOAuthの同意・Refresh Token・Access Tokenの行の数を、この順にD1から読む。
 */
async function oauthRowCountsOf(userId: string): Promise<number[]> {
  const counts = await env.DB.batch<{ count: number }>(
    ["oauth_consent", "oauth_refresh_token", "oauth_access_token"].map((table) =>
      env.DB.prepare(`SELECT count(*) AS count FROM ${table} WHERE user_id = ?`).bind(userId),
    ),
  );
  return counts.map(({ results }) => results[0]!.count);
}

/**
 * 利用者の固定情報と状態をD1から読む。
 */
function findUserRow(userId: string) {
  return env.DB.prepare(
    `SELECT name, description, role, points_status, is_profile_public, is_basic_info_public,
      is_point_list_public, is_point_packages_public, is_connections_public, is_history_public
    FROM user WHERE id = ?`,
  )
    .bind(userId)
    .first();
}

/**
 * 利用者の表示名・説明・公開設定を、初期値と違う値にする。
 */
function fillProfile(userId: string): Promise<void> {
  return updateUserRow(userId, {
    name: "登録した名前",
    description: "説明",
    isProfilePublic: true,
    isBasicInfoPublic: true,
    isPointListPublic: true,
    isPointPackagesPublic: true,
    isConnectionsPublic: true,
    isHistoryPublic: true,
  });
}

/**
 * 利用者のセッションのトークンをD1から読む。
 */
async function findSessionTokens(userId: string): Promise<string[]> {
  const { results } = await env.DB.prepare("SELECT token FROM session WHERE user_id = ?")
    .bind(userId)
    .all<{ token: string }>();
  return results.map((row) => row.token);
}

/**
 * 利用者の標準Accountの行の認証元IDを、昇順にD1から読む。
 */
async function findProviderIds(userId: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    "SELECT provider_id FROM account WHERE user_id = ? ORDER BY provider_id",
  )
    .bind(userId)
    .all<{ provider_id: string }>();
  return results.map((row) => row.provider_id);
}

/**
 * 初回登録・退会・再開で戻す、固定情報の初期値。
 */
const INITIAL_PROFILE = {
  name: "仮ユーザー",
  description: "",
  is_profile_public: 0,
  is_basic_info_public: 0,
  is_point_list_public: 0,
  is_point_packages_public: 0,
  is_connections_public: 0,
  is_history_public: 0,
};

/**
 * 退会の確認・確定と、退会した本人の再開を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会ボタン
 */
describe("退会の確認", () => {
  it("一般の利用者は退会でき、解除する管理者所属はない", async () => {
    const { browser } = await signInAsNewUser();

    const response = await sendEmptyJson(browser, "QUERY", "/api/v1/me/closure/preview");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { closable: true, adminMemberships: [] },
    });
  });

  it.each([
    ["操作できる別のappAdminがいれば、退会できる", {}, true],
    ["別のappAdminがログイン停止中なら、退会できない", { banned: true }, false],
  ] satisfies [string, UserRowState, boolean][])("appAdminは、%s", async (_, other, closable) => {
    const admin = await signInAsAppAdmin();
    await insertUser({ role: "appAdmin", ...other });

    const response = await sendEmptyJson(admin.browser, "QUERY", "/api/v1/me/closure/preview");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { closable, adminMemberships: [{ targetType: "APP", targetId: null, name: null }] },
    });
  });
});

describe("退会の確認の管理者所属", () => {
  it("appAdmin・評価軸・パッケージ・OAuthクライアントの順に、解除する管理者所属を対象の種類・ID・名前で返す", async () => {
    const admin = await signInAsAppAdmin();
    await insertUser({ role: "appAdmin" });
    const other = await signInAsNewUser();
    const criterion = await createEvaluationCriterion(other.browser, { name: "軸" });
    const pointPackage = await createPointPackage(other.browser, [axisOf(criterion)], {
      name: "パッケージ",
    });
    await insertAdminMember(criterion, admin.userId);
    await insertPackageAdminMember(pointPackage, admin.userId);
    const clientId = await insertOAuthClient({
      adminUserIds: [admin.userId, other.userId],
      name: "アプリ",
    });

    const response = await sendEmptyJson(admin.browser, "QUERY", "/api/v1/me/closure/preview");

    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toEqual({
      closable: true,
      adminMemberships: [
        { targetType: "APP", targetId: null, name: null },
        { targetType: "EVALUATION_CRITERION", targetId: criterion, name: "軸" },
        { targetType: "POINT_PACKAGE", targetId: pointPackage, name: "パッケージ" },
        { targetType: "OAUTH_CLIENT", targetId: clientId, name: "アプリ" },
      ],
    });
  });
});

/**
 * パッケージの管理者のユーザーIDをD1から読む。
 */
async function packageAdminUserIdsOf(pointPackageId: string): Promise<string[]> {
  const { results } = await env.DB.prepare("SELECT user_id FROM member WHERE organization_id = ?")
    .bind(await packageOrganizationIdOf(pointPackageId))
    .all<{ user_id: string }>();
  return results.map((row) => row.user_id);
}

describe("退会の確定の管理者所属と自動分配", () => {
  it("最後の1人でも評価軸・パッケージ・OAuthクライアントの管理者所属を解除してクライアントを残し、自動分配を登録0件・無効のバージョンで解除する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const criterion = await createEvaluationCriterion(browser);
    const pointPackage = await createPointPackage(browser, [axisOf(criterion)]);
    const { clientId } = await registerOAuthClient(browser);
    await putAutoDistributionSetting(browser, {
      enabled: true,
      distributionBasis: "PERCENT",
      distributionValue: "10",
      targets: [{ pointPackageId: pointPackage, weight: 1 }],
    });

    const response = await sendEmptyJson(browser, "POST", "/api/v1/me/closure");

    expect(response.status).toBe(200);
    expect(await adminUserIdsOf(criterion)).toEqual([]);
    expect(await packageAdminUserIdsOf(pointPackage)).toEqual([]);
    const client = await env.DB.prepare(
      `SELECT (SELECT count(*) FROM oauth_client WHERE client_id = ?1) AS clients,
        (SELECT count(*) FROM member JOIN oauth_client ON oauth_client.reference_id = member.organization_id
          WHERE oauth_client.client_id = ?1) AS admins`,
    )
      .bind(clientId)
      .first();
    expect(client).toEqual({ clients: 1, admins: 0 });
    const versions = await findAutoDistributionVersions(userId);
    expect(versions).toHaveLength(2);
    expect(versions[0]!.targets).toHaveLength(1);
    expect(versions[1]).toMatchObject({
      enabled: 0,
      distribution_basis: null,
      distribution_value: null,
      targets: [],
    });
  });

  it.each([
    ["自動分配を設定していない", null],
    ["登録0件で無効にした", { enabled: false, targets: [] }],
  ])("%s本人の退会では、自動分配のバージョンを足さない", async (_, setting) => {
    const { browser, userId } = await signInAsNewUser();
    if (setting !== null) await putAutoDistributionSetting(browser, setting);
    const before = await findAutoDistributionVersions(userId);

    const response = await sendEmptyJson(browser, "POST", "/api/v1/me/closure");

    expect(response.status).toBe(200);
    expect(await findAutoDistributionVersions(userId)).toEqual(before);
  });

  it("登録0件で無効でも、分配する額の決め方と値を持つ本人の退会では、それらを消したバージョンを足す", async () => {
    const { browser, userId } = await signInAsNewUser();
    await putAutoDistributionSetting(browser, {
      enabled: false,
      distributionBasis: "PERCENT",
      distributionValue: "10",
      targets: [],
    });

    const response = await sendEmptyJson(browser, "POST", "/api/v1/me/closure");

    expect(response.status).toBe(200);
    const versions = await findAutoDistributionVersions(userId);
    expect(versions).toHaveLength(2);
    expect(versions[1]).toMatchObject({
      enabled: 0,
      distribution_basis: null,
      distribution_value: null,
      targets: [],
    });
  });
});

describe("退会の確定", () => {
  it("固定情報を初期値へ戻してCLOSEDにし、appAdminと本人の全セッションを解除し、監査ログへ記録する", async () => {
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});
    const login = googleLogin();
    const browser = createTestBrowser();
    await signInWith(browser, login);
    await signInWith(createTestBrowser(), login);
    const userId = await findLoginOwnerId(login);
    await fillProfile(userId);
    await updateUserRow(userId, { role: "appAdmin" });
    await insertUser({ role: "appAdmin" });

    const response = await sendEmptyJson(browser, "POST", "/api/v1/me/closure");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { userId, pointsStatus: "CLOSED" } });
    expect(await findUserRow(userId)).toEqual({
      ...INITIAL_PROFILE,
      role: "user",
      points_status: "CLOSED",
    });
    expect(await findSessionTokens(userId)).toEqual([]);
    expect(auditOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "AUDIT",
        operation: "closeAccount",
        outcome: "SUCCESS",
        code: "ACCOUNTS_LINKS_RELEASED",
        releasedLinkCount: 0,
        previousStatus: "ACTIVE",
        nextStatus: "CLOSED",
      }),
    );
  });

  it("本人の受信通知だけを削除し、他人の通知を残す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const other = await insertUser();
    const criterionId = await insertEvaluationCriterion({ updatedByUserId: userId });
    await insertAdminMember(criterionId, userId);
    await insertAdminMember(criterionId, other);
    // 評価軸の停止を、本人と他の管理者へ通知しておく。
    await sendJson(browser, "PATCH", `/api/v1/evaluation-criteria/${criterionId}`, {
      expectedVersion: 1,
      status: "INACTIVE",
    });
    expect(await notificationsOf(userId)).toHaveLength(1);

    const response = await sendEmptyJson(browser, "POST", "/api/v1/me/closure");

    expect(response.status).toBe(200);
    expect(await notificationsOf(userId)).toEqual([]);
    expect(await notificationsOf(other)).toHaveLength(1);
  });

  it("本人のOAuthの同意・Refresh Token・Access Tokenだけを削除し、クライアントと他人の認可を残す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const other = await signInAsNewUser();
    const client = await registerOAuthClient(other.browser);
    await obtainTokens(browser, client, "openid offline_access points:read");
    // resourceを付けない認可では、不透明なAccess TokenをD1へ保存する。
    await obtainTokens(browser, client, "openid offline_access", null);
    await obtainTokens(other.browser, client, "openid offline_access", null);
    expect(await oauthRowCountsOf(userId)).toEqual([1, 2, 1]);

    const response = await sendEmptyJson(browser, "POST", "/api/v1/me/closure");

    expect(response.status).toBe(200);
    expect(await oauthRowCountsOf(userId)).toEqual([0, 0, 0]);
    expect(await oauthRowCountsOf(other.userId)).toEqual([1, 1, 1]);
    const clients = await env.DB.prepare("SELECT client_id FROM oauth_client WHERE client_id = ?")
      .bind(client.clientId)
      .all();
    expect(clients.results).toEqual([{ client_id: client.clientId }]);
  });

  it("本人のAccounts連携の行だけを削除し、ログイン用のアカウントと他人の連携を残し、解除件数を監査ログへ記録する", async () => {
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});
    const login = googleLogin();
    const browser = createTestBrowser();
    await signInWith(browser, login);
    const userId = await findLoginOwnerId(login);
    const otherUserId = await insertUser();
    for (const [owner, accountsUserId] of [
      [userId, "closing-1"],
      [userId, "closing-2"],
      [otherUserId, "kept"],
    ] as const) {
      await insertAccountsLink({ userId: owner, connectionId: "acon_1", accountsUserId });
    }

    const response = await sendEmptyJson(browser, "POST", "/api/v1/me/closure");

    expect(response.status).toBe(200);
    expect(await findProviderIds(userId)).toEqual(["google"]);
    expect(await findProviderIds(otherUserId)).toEqual(["accounts-acon_1"]);
    const closureAudits = auditOutput.mock.calls.filter(
      ([entry]) => (entry as { operation?: string }).operation === "closeAccount",
    );
    expect(closureAudits).toEqual([
      [
        expect.objectContaining({
          outcome: "SUCCESS",
          code: "ACCOUNTS_LINKS_RELEASED",
          releasedLinkCount: 2,
          previousStatus: "ACTIVE",
          nextStatus: "CLOSED",
        }),
      ],
    ]);
  });

  it("同じブラウザの他のアカウントのログインは保ち、退会したアカウントのCookieだけを消す", async () => {
    const browser = createTestBrowser();
    const kept = googleLogin();
    const closing = googleLogin();
    await signInWith(browser, kept);
    await signInWith(browser, closing);
    const keptId = await findLoginOwnerId(kept);
    const [closingToken = ""] = await findSessionTokens(await findLoginOwnerId(closing));
    const [keptToken = ""] = await findSessionTokens(keptId);

    const response = await sendEmptyJson(browser, "POST", "/api/v1/me/closure");

    expect(response.status).toBe(200);
    const expiredCookieNames = response.headers
      .getSetCookie()
      .filter((setCookie) => /max-age=0/i.test(setCookie))
      .map((setCookie) => setCookie.slice(0, setCookie.indexOf("=")));
    expect(expiredCookieNames).toEqual(
      expect.arrayContaining([
        "points.session_token",
        `points.session_token_multi-${closingToken.toLowerCase()}`,
      ]),
    );
    expect(expiredCookieNames.join()).not.toContain(keptToken.toLowerCase());
    const deviceSessions = await browser.fetch("/api/auth/multi-session/list-device-sessions");
    const sessions = await deviceSessions.json<{ user: { id: string } }[]>();
    expect(sessions.map((session) => session.user.id)).toEqual([keptId]);
  });

  it("操作できる最後のappAdminは、409 ACCOUNT_CLOSE_LAST_ADMIN で拒否し、情報を変えない", async () => {
    const admin = await signInAsAppAdmin();
    await fillProfile(admin.userId);
    const before = await findUserRow(admin.userId);

    const response = await sendEmptyJson(admin.browser, "POST", "/api/v1/me/closure");

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSE_LAST_ADMIN" });
    expect(await findUserRow(admin.userId)).toEqual(before);
    expect(await findSessionTokens(admin.userId)).toHaveLength(1);
  });
});

describe("再開", () => {
  it("退会済みの本人は再開の確認を呼べる", async () => {
    const { browser } = await signInAsClosedUser();

    const response = await sendEmptyJson(browser, "QUERY", "/api/v1/me/reopening/preview");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { points: [] } });
  });

  it("退会したアカウントで再びログインして再開すると、同じユーザーIDのまま初期状態で利用を再開し、監査ログへ記録する", async () => {
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});
    const login = googleLogin();
    const firstBrowser = createTestBrowser();
    await signInWith(firstBrowser, login);
    await sendEmptyJson(firstBrowser, "POST", "/api/v1/me/closure");
    const browser = createTestBrowser();
    await signInWith(browser, login);
    const userId = await findLoginOwnerId(login);

    const response = await sendEmptyJson(browser, "POST", "/api/v1/me/reopening");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { userId, pointsStatus: "ACTIVE" } });
    expect(await findUserRow(userId)).toEqual({
      ...INITIAL_PROFILE,
      role: "user",
      points_status: "ACTIVE",
    });
    const afterReopening = await sendEmptyJson(browser, "QUERY", "/api/v1/me/closure/preview");
    expect(afterReopening.status).toBe(200);
    expect(auditOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "AUDIT",
        operation: "reopenAccount",
        outcome: "SUCCESS",
        previousStatus: "CLOSED",
        nextStatus: "ACTIVE",
      }),
    );
  });

  it("退会で金額の公開設定を消して残高・累計評価額を残し、再開の確認で非公開・停止中の軸と0・負の額を評価軸ID昇順で返す", async () => {
    const login = googleLogin();
    const firstBrowser = createTestBrowser();
    await signInWith(firstBrowser, login);
    const userId = await findLoginOwnerId(login);
    const prefix = `criterion_${crypto.randomUUID()}`;
    const stopped = await insertEvaluationCriterion({
      id: `${prefix}-2`,
      name: "停止中の非公開の軸",
      status: "INACTIVE",
      isPublic: false,
      updatedByUserId: userId,
    });
    const negative = await insertEvaluationCriterion({
      id: `${prefix}-1`,
      name: "負の残高の軸",
      updatedByUserId: userId,
    });
    await insertPointAccount({ userId, evaluationCriterionId: stopped });
    await insertPointAccount({
      userId,
      evaluationCriterionId: negative,
      balance: "-5.5",
      evaluationTotal: "3",
    });
    await insertAmountVisibility({
      userId,
      evaluationCriterionId: negative,
      isBalancePublic: true,
      isEvaluationTotalPublic: true,
    });

    await sendEmptyJson(firstBrowser, "POST", "/api/v1/me/closure");
    const browser = createTestBrowser();
    await signInWith(browser, login);
    const response = await sendEmptyJson(browser, "QUERY", "/api/v1/me/reopening/preview");

    const visibilities = await env.DB.prepare(
      "SELECT count(*) AS count FROM point_amount_visibility WHERE user_id = ?",
    )
      .bind(userId)
      .first<number>("count");
    expect(visibilities).toBe(0);
    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toEqual({
      points: [
        {
          evaluationCriterionId: negative,
          name: "負の残高の軸",
          balance: "-5.5",
          evaluationTotal: "3",
        },
        {
          evaluationCriterionId: stopped,
          name: "停止中の非公開の軸",
          balance: "0",
          evaluationTotal: "0",
        },
      ],
    });
  });

  it("利用中の本人の再開は、何も変えずに同じ結果を返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    await fillProfile(userId);
    const before = await findUserRow(userId);

    const response = await sendEmptyJson(browser, "POST", "/api/v1/me/reopening");

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { userId, pointsStatus: "ACTIVE" } });
    expect(await findUserRow(userId)).toEqual(before);
  });
});
