import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  findLoginOwnerId,
  googleLogin,
  signInAsAppAdmin,
  signInAsClosedUser,
  signInAsNewUser,
  signInWith,
} from "../../test/support/oauth-login";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { insertUser, removeAllAppAdmins, type UserRowState } from "../../test/support/user-rows";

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
async function fillProfile(userId: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE user SET name = '登録した名前', description = '説明', is_profile_public = 1,
      is_basic_info_public = 1, is_point_list_public = 1, is_point_packages_public = 1,
      is_connections_public = 1, is_history_public = 1
    WHERE id = ?`,
  )
    .bind(userId)
    .run();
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

describe("退会の確定", () => {
  it("固定情報を初期値へ戻してCLOSEDにし、appAdminと本人の全セッションを解除し、監査ログへ記録する", async () => {
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});
    const login = googleLogin();
    const browser = createTestBrowser();
    await signInWith(browser, login);
    await signInWith(createTestBrowser(), login);
    const userId = await findLoginOwnerId(login);
    await fillProfile(userId);
    await env.DB.prepare("UPDATE user SET role = 'appAdmin' WHERE id = ?").bind(userId).run();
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
        previousStatus: "ACTIVE",
        nextStatus: "CLOSED",
      }),
    );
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
