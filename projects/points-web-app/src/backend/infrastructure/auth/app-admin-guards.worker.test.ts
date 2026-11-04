import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { signInAsAppAdmin } from "../../test/support/oauth-login";
import { insertUser, removeAllAppAdmins, type UserRowState } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 利用者の`role`・`banned`をD1から読む。
 */
function findUserState(userId: string) {
  return env.DB.prepare("SELECT role, banned FROM user WHERE id = ?")
    .bind(userId)
    .first<{ role: string; banned: number }>();
}

/**
 * Adminプラグインの標準の`/admin/set-role`・`/admin/ban-user`・`/admin/list-users`に掛けた、全体管理者の規則を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
describe("全体管理者の付与", () => {
  it("操作できる利用者へappAdminを付与し、監査ログへ記録する", async () => {
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});
    const admin = await signInAsAppAdmin();
    const targetId = await insertUser();

    const response = await admin.browser.postJson("/api/auth/admin/set-role", {
      userId: targetId,
      role: "appAdmin",
    });

    expect(response.status).toBe(200);
    expect(await findUserState(targetId)).toMatchObject({ role: "appAdmin" });
    expect(auditOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "AUDIT",
        operation: "grantAppAdmin",
        outcome: "SUCCESS",
        requestId: response.headers.get("x-request-id"),
      }),
    );
  });

  it("ログイン停止中を含めて20人に達していれば、409 ADMIN_LIMIT_REACHED で拒否する", async () => {
    const admin = await signInAsAppAdmin();
    await insertUser({ role: "appAdmin", banned: true });
    for (let count = 2; count < 20; count += 1) await insertUser({ role: "appAdmin" });
    const targetId = await insertUser();

    const response = await admin.browser.postJson("/api/auth/admin/set-role", {
      userId: targetId,
      role: "appAdmin",
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "ADMIN_LIMIT_REACHED" });
    expect(await findUserState(targetId)).toMatchObject({ role: "user" });
  });

  it.each([
    ["ログイン停止中", { banned: true }],
    ["退会済み", { pointsStatus: "CLOSED" }],
  ] satisfies [string, UserRowState][])(
    "%sの利用者への付与は、409 ADMIN_TARGET_UNAVAILABLE で拒否する",
    async (_, state) => {
      const admin = await signInAsAppAdmin();
      const targetId = await insertUser(state);

      const response = await admin.browser.postJson("/api/auth/admin/set-role", {
        userId: targetId,
        role: "appAdmin",
      });

      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "ADMIN_TARGET_UNAVAILABLE" });
      expect(await findUserState(targetId)).toMatchObject({ role: "user" });
    },
  );

  it("存在しない利用者への付与は、409 ADMIN_TARGET_UNAVAILABLE で拒否する", async () => {
    const admin = await signInAsAppAdmin();

    const response = await admin.browser.postJson("/api/auth/admin/set-role", {
      userId: "unknown-user",
      role: "appAdmin",
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "ADMIN_TARGET_UNAVAILABLE" });
  });

  it("roleの配列の指定は、400 VALIDATION_ERROR で拒否する", async () => {
    const admin = await signInAsAppAdmin();
    const targetId = await insertUser();

    const response = await admin.browser.postJson("/api/auth/admin/set-role", {
      userId: targetId,
      role: ["appAdmin", "user"],
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await findUserState(targetId)).toMatchObject({ role: "user" });
  });
});

describe("全体管理者の解除", () => {
  it("操作できる最後のappAdminが自分を解除すると、409 ADMIN_CHANGE_LAST_ADMIN で拒否し、拒否を1件だけ監査ログへ記録する", async () => {
    const admin = await signInAsAppAdmin();
    await insertUser({ role: "appAdmin", banned: true });
    const logOutput = vi.spyOn(console, "info").mockImplementation(() => {});

    const response = await admin.browser.postJson("/api/auth/admin/set-role", {
      userId: admin.userId,
      role: "user",
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "ADMIN_CHANGE_LAST_ADMIN" });
    expect(await findUserState(admin.userId)).toMatchObject({ role: "appAdmin" });
    const audits = logOutput.mock.calls.flat().filter((log) => log?.event === "AUDIT");
    expect(audits).toEqual([
      expect.objectContaining({
        operation: "revokeAppAdmin",
        outcome: "REJECTED",
        code: "ADMIN_CHANGE_LAST_ADMIN",
        requestId: response.headers.get("x-request-id"),
      }),
    ]);
  });

  it("操作できる別のappAdminがいれば、自分を解除できる", async () => {
    const admin = await signInAsAppAdmin();
    await insertUser({ role: "appAdmin" });

    const response = await admin.browser.postJson("/api/auth/admin/set-role", {
      userId: admin.userId,
      role: "user",
    });

    expect(response.status).toBe(200);
    expect(await findUserState(admin.userId)).toMatchObject({ role: "user" });
  });
});

describe("ログイン停止", () => {
  it("期限つきの停止は、400 VALIDATION_ERROR で拒否する", async () => {
    const admin = await signInAsAppAdmin();
    const targetId = await insertUser();

    const response = await admin.browser.postJson("/api/auth/admin/ban-user", {
      userId: targetId,
      banExpiresIn: 3600,
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR" });
    expect(await findUserState(targetId)).toMatchObject({ banned: 0 });
  });

  it("期限なしで停止できる", async () => {
    const admin = await signInAsAppAdmin();
    const targetId = await insertUser();

    const response = await admin.browser.postJson("/api/auth/admin/ban-user", {
      userId: targetId,
    });

    expect(response.status).toBe(200);
    expect(await findUserState(targetId)).toMatchObject({ banned: 1 });
  });
});

describe("全体管理者・ログイン停止中の利用者の一覧", () => {
  it("roleで絞り込んで、全体管理者の一覧を取得できる", async () => {
    const admin = await signInAsAppAdmin();
    const otherAdminId = await insertUser({ role: "appAdmin" });
    await insertUser();

    const query = new URLSearchParams({
      filterField: "role",
      filterValue: "appAdmin",
      sortBy: "name",
    });
    const response = await admin.browser.fetch(`/api/auth/admin/list-users?${query}`);

    expect(response.status).toBe(200);
    const { users } = await response.json<{ users: { id: string }[] }>();
    expect(users.map((user) => user.id).sort()).toEqual([admin.userId, otherAdminId].sort());
  });

  it("全体管理者の一覧は、limit・offsetで分けて取得できる", async () => {
    const admin = await signInAsAppAdmin();
    await insertUser({ role: "appAdmin" });

    const response = await admin.browser.fetch(
      "/api/auth/admin/list-users?filterField=role&filterOperator=eq&filterValue=appAdmin&limit=1&offset=1",
    );

    expect(response.status).toBe(200);
    const { users, total } = await response.json<{ users: unknown[]; total: number }>();
    expect({ count: users.length, total }).toEqual({ count: 1, total: 2 });
  });

  it("bannedで絞り込んで、ログイン停止中の利用者の一覧を取得できる", async () => {
    const admin = await signInAsAppAdmin();
    const bannedId = await insertUser({ banned: true });
    const activeId = await insertUser();

    const response = await admin.browser.fetch(
      "/api/auth/admin/list-users?filterField=banned&filterValue=true",
    );

    expect(response.status).toBe(200);
    const { users } = await response.json<{ users: { id: string; banned: boolean }[] }>();
    const ids = users.map((user) => user.id);
    expect(ids).toContain(bannedId);
    expect(ids).not.toContain(activeId);
    expect(users.every((user) => user.banned)).toBe(true);
  });

  it.each([
    ["絞り込みのない一覧", ""],
    ["絞り込みのない並べ替え", "sortBy=name"],
    ["絞り込みのない検索", "searchField=name&searchValue=x"],
    ["eq以外の演算子", "filterField=role&filterOperator=ne&filterValue=appAdmin"],
    ["一般の利用者の一覧", "filterField=role&filterValue=user"],
    ["ログイン停止していない利用者の一覧", "filterField=banned&filterValue=false"],
    ["小文字のtrue以外の値", "filterField=banned&filterValue=TRUE"],
    ["値の配列", "filterField=role&filterValue=appAdmin&filterValue=user"],
    ["許していない列での絞り込み", "filterField=description&filterValue=x"],
    ["列を指定しない絞り込み", "filterValue=x"],
    ["許していない列での並べ替え", "filterField=role&filterValue=appAdmin&sortBy=description"],
    [
      "許していない列での検索",
      "filterField=role&filterValue=appAdmin&searchField=email&searchValue=x",
    ],
    ["列を指定しない検索", "filterField=role&filterValue=appAdmin&searchValue=x"],
  ])("%sは、400 VALIDATION_ERROR で拒否する", async (_, query) => {
    const admin = await signInAsAppAdmin();

    const response = await admin.browser.fetch(`/api/auth/admin/list-users?${query}`);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_ERROR" });
  });
});
