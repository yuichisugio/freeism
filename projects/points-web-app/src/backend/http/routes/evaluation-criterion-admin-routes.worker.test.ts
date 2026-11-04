import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  adminUserIdsOf,
  createEvaluationCriterion,
  insertAdminMember,
  sendJson,
} from "../../test/support/evaluation-criteria";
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
 * 評価軸の管理者の追加を送る。
 */
function addAdmin(browser: TestBrowser, id: string, userId: string): Promise<Response> {
  return sendJson(browser, "POST", `/api/v1/evaluation-criteria/${id}/admins`, { userId });
}

/**
 * 評価軸の管理者の解除を送る。
 */
function removeAdmin(browser: TestBrowser, id: string, userId: string): Promise<Response> {
  return browser.fetch(`/api/v1/evaluation-criteria/${id}/admins/${userId}`, {
    method: "DELETE",
  });
}

/**
 * 評価軸の管理者の追加・解除・退出を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1evaluation-criteriaevaluationcriterionidadmins
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
describe("評価軸の管理者の追加", () => {
  it("新しい管理者を追加し、201と管理者の要素を返して監査ログへ記録する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const target = await insertUser({ name: "追加する人" });
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

    const response = await addAdmin(browser, id, target);

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      data: { hidden: false, userId: target, name: "追加する人", addedAt: expect.any(String) },
    });
    expect(await adminUserIdsOf(id)).toEqual([userId, target]);
    expect(auditOutput.mock.calls.map(([entry]) => entry)).toEqual([
      expect.objectContaining({
        event: "AUDIT",
        operation: "addEvaluationCriterionAdmin",
        outcome: "SUCCESS",
      }),
    ]);
  });

  it("既に管理者の利用者は、所属を重ねずに200を返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);

    const response = await addAdmin(browser, id, userId);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { hidden: false, userId } });
    expect(await adminUserIdsOf(id)).toEqual([userId]);
  });

  it.each([
    ["退会済み", { pointsStatus: "CLOSED" }],
    ["ログイン停止中", { banned: true }],
  ] satisfies [string, UserRowState][])(
    "%sの利用者は、409 ADMIN_TARGET_UNAVAILABLE で拒否する",
    async (_, state) => {
      const { browser, userId } = await signInAsNewUser();
      const id = await createEvaluationCriterion(browser);
      const target = await insertUser(state);

      const response = await addAdmin(browser, id, target);

      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "ADMIN_TARGET_UNAVAILABLE" });
      expect(await adminUserIdsOf(id)).toEqual([userId]);
    },
  );

  it("存在しない利用者と、既に管理者でもログイン停止中の利用者は、409 ADMIN_TARGET_UNAVAILABLE で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const bannedAdmin = await insertUser();
    await insertAdminMember(id, bannedAdmin);
    await updateUserRow(bannedAdmin, { banned: true });

    const missing = await addAdmin(browser, id, "missing-user");
    const banned = await addAdmin(browser, id, bannedAdmin);

    expect(missing.status).toBe(409);
    expect(banned.status).toBe(409);
    expect(await banned.json()).toMatchObject({ code: "ADMIN_TARGET_UNAVAILABLE" });
  });

  it("管理者が20人に達した軸への追加は、409 ADMIN_LIMIT_REACHED で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    for (let count = 1; count < 20; count += 1) {
      await insertAdminMember(id, await insertUser());
    }
    const target = await insertUser();

    const response = await addAdmin(browser, id, target);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "ADMIN_LIMIT_REACHED" });
    expect(await adminUserIdsOf(id)).toHaveLength(20);
  });

  it.each([
    ["公開の軸", true, 403],
    ["非公開の軸", false, 404],
  ])("管理者でない利用者による%sへの追加は、%iで拒否する", async (_, isPublic, status) => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser, { isPublic });
    const other = await signInAsNewUser();

    const response = await addAdmin(other.browser, id, other.userId);

    expect(response.status).toBe(status);
  });

  it("本文にユーザーIDがない要求は、422で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);

    const response = await sendJson(
      browser,
      "POST",
      `/api/v1/evaluation-criteria/${id}/admins`,
      {},
    );

    expect(response.status).toBe(422);
  });
});

describe("評価軸の管理者の解除と退出", () => {
  it("管理者は、別の管理者を解除できる", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const other = await insertUser();
    await insertAdminMember(id, other);
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

    const response = await removeAdmin(browser, id, other);

    expect(response.status).toBe(204);
    expect(await adminUserIdsOf(id)).toEqual([userId]);
    expect(auditOutput.mock.calls.map(([entry]) => entry)).toEqual([
      expect.objectContaining({ operation: "removeEvaluationCriterionAdmin", outcome: "SUCCESS" }),
    ]);
  });

  it("最後の管理者も、自分のユーザーIDを指定して退出できる", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);

    const response = await removeAdmin(browser, id, userId);

    expect(response.status).toBe(204);
    expect(await adminUserIdsOf(id)).toEqual([]);
  });

  it("管理者に登録されていないappAdminも、管理者を解除できる", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const appAdmin = await signInAsAppAdmin();
    const { userId } = await signInAsNewUser();
    await insertAdminMember(id, userId);

    const response = await removeAdmin(appAdmin.browser, id, userId);

    expect(response.status).toBe(204);
    expect(await adminUserIdsOf(id)).not.toContain(userId);
  });

  it("管理者でない利用者の指定は、404 RESOURCE_NOT_FOUND で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const other = await insertUser();

    const response = await removeAdmin(browser, id, other);

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
  });

  it("管理者でない利用者による公開の軸の解除は、403で拒否する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser, { isPublic: true });
    const other = await signInAsNewUser();

    const response = await removeAdmin(other.browser, id, userId);

    expect(response.status).toBe(403);
    const count = await env.DB.prepare("SELECT count(*) AS count FROM member WHERE user_id = ?")
      .bind(userId)
      .first("count");
    expect(count).toBe(1);
  });
});
