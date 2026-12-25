import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { sendJson } from "../../test/support/evaluation-criteria";
import { notificationsOf } from "../../test/support/notifications";
import { insertOAuthClient, registerOAuthClient } from "../../test/support/oauth-clients";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import type { TestBrowser } from "../../test/support/test-browser";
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
 * クライアントの管理者の追加を送る。
 */
function addAdmin(browser: TestBrowser, clientId: string, userId: string): Promise<Response> {
  return sendJson(browser, "POST", `/api/v1/oauth-clients/${clientId}/admins`, { userId });
}

/**
 * クライアントの管理者の解除を送る。
 */
function removeAdmin(browser: TestBrowser, clientId: string, userId: string): Promise<Response> {
  return browser.fetch(`/api/v1/oauth-clients/${clientId}/admins/${userId}`, {
    method: "DELETE",
  });
}

/**
 * クライアントの管理者のユーザーIDを、追加日時の古い順に読む。
 */
async function adminUserIdsOf(clientId: string): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT member.user_id FROM member
    JOIN oauth_client ON oauth_client.reference_id = member.organization_id
    WHERE oauth_client.client_id = ? ORDER BY member.created_at, member.user_id`,
  )
    .bind(clientId)
    .all<{ user_id: string }>();
  return results.map((row) => row.user_id);
}

/**
 * 本人の管理者の変更の通知の、対象と`detail`を返す。
 */
async function adminRoleChangesOf(userId: string) {
  return (await notificationsOf(userId))
    .filter(({ notificationType }) => notificationType === "ADMIN_ROLE_CHANGE")
    .map(({ targets, detail }) => ({ targets, detail }));
}

// --------------------------------------------------

/**
 * クライアントの管理者の追加を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1oauth-clientsclientidadmins
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
describe("OAuthクライアントの管理者の追加", () => {
  it("新しい管理者を追加して201と管理者の要素を返し、追加した本人へ通知して監査ログへ記録する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const { clientId } = await registerOAuthClient(browser, { name: "共同のアプリ" });
    const target = await insertUser({ name: "追加する人" });
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

    const response = await addAdmin(browser, clientId, target);

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      data: { userId: target, name: "追加する人", addedAt: expect.any(String) },
    });
    expect(await adminUserIdsOf(clientId)).toEqual([userId, target]);
    expect(await adminRoleChangesOf(target)).toEqual([
      {
        targets: [{ type: "OAUTH_CLIENT", id: clientId, name: "共同のアプリ" }],
        detail: { change: "ADDED" },
      },
    ]);
    expect(auditOutput.mock.calls.map(([entry]) => entry)).toContainEqual(
      expect.objectContaining({
        operation: "addOAuthClientAdmin",
        resourceType: "OAUTH_CLIENT",
        outcome: "SUCCESS",
      }),
    );
  });

  it("既に管理者の利用者は、所属を重ねずに200を返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const { clientId } = await registerOAuthClient(browser);

    const response = await addAdmin(browser, clientId, userId);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { userId } });
    expect(await adminUserIdsOf(clientId)).toEqual([userId]);
  });

  it("追加した管理者は、クライアントを一覧で読み、更新できる", async () => {
    const { browser } = await signInAsNewUser();
    const { clientId } = await registerOAuthClient(browser);
    const added = await signInAsNewUser();
    await addAdmin(browser, clientId, added.userId);

    const listed = await sendJson(added.browser, "QUERY", "/api/v1/oauth-clients", {});
    const updated = await sendJson(added.browser, "PATCH", `/api/v1/oauth-clients/${clientId}`, {
      name: "共同管理者が変えた名前",
    });

    const { data } = await listed.json<{ data: { clientId: string }[] }>();
    expect(data.map((client) => client.clientId)).toEqual([clientId]);
    expect(updated.status).toBe(200);
    expect(await updated.json()).toMatchObject({ data: { name: "共同管理者が変えた名前" } });
  });

  it.each([
    ["退会済み", { pointsStatus: "CLOSED" }],
    ["ログイン停止中", { banned: true }],
  ] satisfies [string, UserRowState][])(
    "%sの利用者は、409 ADMIN_TARGET_UNAVAILABLE で拒否する",
    async (_, state) => {
      const { browser, userId } = await signInAsNewUser();
      const { clientId } = await registerOAuthClient(browser);
      const target = await insertUser(state);

      const response = await addAdmin(browser, clientId, target);

      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "ADMIN_TARGET_UNAVAILABLE" });
      expect(await adminUserIdsOf(clientId)).toEqual([userId]);
    },
  );

  it("管理者が20人に達したクライアントへの追加は、409 ADMIN_LIMIT_REACHED で拒否する", async () => {
    const { userId } = await signInAsNewUser();
    const admins = [userId];
    for (let count = 1; count < 20; count += 1) admins.push(await insertUser());
    const clientId = await insertOAuthClient({ adminUserIds: admins });
    const { browser } = await signInAsAppAdmin();

    const response = await addAdmin(browser, clientId, await insertUser());

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "ADMIN_LIMIT_REACHED" });
    expect(await adminUserIdsOf(clientId)).toHaveLength(20);
  });

  it("追加先の管理件数が5件に達していれば、409 OAUTH_CLIENT_LIMIT_REACHED で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const { clientId } = await registerOAuthClient(browser);
    const target = await insertUser();
    for (let count = 0; count < 5; count += 1) {
      await insertOAuthClient({ adminUserIds: [target] });
    }

    const response = await addAdmin(browser, clientId, target);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "OAUTH_CLIENT_LIMIT_REACHED" });
    expect(await adminUserIdsOf(clientId)).not.toContain(target);
  });

  it("管理者でない利用者は403、存在しないクライアントは404で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const { clientId } = await registerOAuthClient(browser);
    const other = await signInAsNewUser();

    const forbidden = await addAdmin(other.browser, clientId, other.userId);
    const missing = await addAdmin(browser, "missing-client", other.userId);

    expect(forbidden.status).toBe(403);
    expect(missing.status).toBe(404);
  });
});

/**
 * クライアントの管理者の解除と退出を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1oauth-clientsclientidadminsuserid
 */
describe("OAuthクライアントの管理者の解除と退出", () => {
  it("管理者は別の管理者を解除でき、解除した本人へ通知する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const { clientId } = await registerOAuthClient(browser, { name: "共同のアプリ" });
    const other = await insertUser();
    await addAdmin(browser, clientId, other);

    const response = await removeAdmin(browser, clientId, other);

    expect(response.status).toBe(204);
    expect(await adminUserIdsOf(clientId)).toEqual([userId]);
    expect((await adminRoleChangesOf(other)).at(-1)).toEqual({
      targets: [{ type: "OAUTH_CLIENT", id: clientId, name: "共同のアプリ" }],
      detail: { change: "REMOVED" },
    });
  });

  it("最後の管理者も退出でき、クライアントは残ってappAdminが管理できる", async () => {
    const { browser, userId } = await signInAsNewUser();
    const { clientId } = await registerOAuthClient(browser);

    const response = await removeAdmin(browser, clientId, userId);
    const listed = await sendJson(browser, "QUERY", "/api/v1/oauth-clients", {});
    const appAdmin = await signInAsAppAdmin();
    const stopped = await sendJson(appAdmin.browser, "PATCH", `/api/v1/oauth-clients/${clientId}`, {
      status: "INACTIVE",
    });

    expect(response.status).toBe(204);
    expect(await adminUserIdsOf(clientId)).toEqual([]);
    expect(await listed.json()).toMatchObject({ data: [] });
    expect(stopped.status).toBe(200);
  });

  it("管理者でない利用者の指定は404、管理者でない利用者による解除は403で拒否する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const { clientId } = await registerOAuthClient(browser);
    const other = await signInAsNewUser();

    const notAdmin = await removeAdmin(browser, clientId, other.userId);
    const forbidden = await removeAdmin(other.browser, clientId, userId);

    expect(notAdmin.status).toBe(404);
    expect(await notAdmin.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    expect(forbidden.status).toBe(403);
    expect(await adminUserIdsOf(clientId)).toEqual([userId]);
  });

  it("ログイン停止中の管理者も、appAdminが解除できる", async () => {
    const { browser } = await signInAsNewUser();
    const { clientId } = await registerOAuthClient(browser);
    const banned = await insertUser();
    await addAdmin(browser, clientId, banned);
    await updateUserRow(banned, { banned: true });
    const appAdmin = await signInAsAppAdmin();

    const response = await removeAdmin(appAdmin.browser, clientId, banned);

    expect(response.status).toBe(204);
    expect(await adminUserIdsOf(clientId)).not.toContain(banned);
  });
});
