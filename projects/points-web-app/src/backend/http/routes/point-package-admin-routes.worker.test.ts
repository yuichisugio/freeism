import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createEvaluationCriterion, sendJson } from "../../test/support/evaluation-criteria";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import {
  axisOf,
  createPointPackage,
  insertPackageAdminMember,
  packageOrganizationIdOf,
} from "../../test/support/point-packages";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser, removeAllAppAdmins } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * パッケージの管理者の追加を送る。
 */
function addAdmin(browser: TestBrowser, id: string, userId: string): Promise<Response> {
  return sendJson(browser, "POST", `/api/v1/point-packages/${id}/admins`, { userId });
}

/**
 * パッケージの管理者の解除を送る。
 */
function removeAdmin(browser: TestBrowser, id: string, userId: string): Promise<Response> {
  return browser.fetch(`/api/v1/point-packages/${id}/admins/${userId}`, { method: "DELETE" });
}

/**
 * パッケージの管理者の所属を、追加日時の古い順にD1から読む。
 */
async function adminRowsOf(pointPackageId: string) {
  const { results } = await env.DB.prepare(
    "SELECT user_id, role FROM member WHERE organization_id = ? ORDER BY created_at, user_id",
  )
    .bind(await packageOrganizationIdOf(pointPackageId))
    .all();
  return results;
}

/**
 * ログインした本人を管理者とするパッケージを作る。
 */
async function createOwnedPackage(browser: TestBrowser): Promise<string> {
  return createPointPackage(browser, [axisOf(await createEvaluationCriterion(browser))]);
}

/**
 * パッケージの管理者の追加・解除・退出を確かめる。
 * 追加・解除の条件は評価軸と共通のため、パッケージの経路と所属のロールを中心に確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1point-packagespointpackageidadmins
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1point-packagespointpackageidadminsuserid
 */
describe("パッケージの管理者の追加", () => {
  it("新しい管理者をpackageAdminとして追加し、201を返して監査ログへ記録する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await createOwnedPackage(browser);
    const target = await insertUser({ name: "追加する人" });
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

    const response = await addAdmin(browser, id, target);

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({
      data: { hidden: false, userId: target, name: "追加する人", addedAt: expect.any(String) },
    });
    expect(await adminRowsOf(id)).toEqual([
      { user_id: userId, role: "packageAdmin" },
      { user_id: target, role: "packageAdmin" },
    ]);
    expect(auditOutput.mock.calls.map(([entry]) => entry)).toEqual([
      expect.objectContaining({
        event: "AUDIT",
        operation: "addPointPackageAdmin",
        resourceType: "POINT_PACKAGE",
        outcome: "SUCCESS",
      }),
    ]);
  });

  it("既に管理者の利用者は、所属を重ねずに200を返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await createOwnedPackage(browser);

    const response = await addAdmin(browser, id, userId);

    expect(response.status).toBe(200);
    expect(await adminRowsOf(id)).toHaveLength(1);
  });

  it("退会済みの利用者は、409 ADMIN_TARGET_UNAVAILABLE で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createOwnedPackage(browser);
    const closed = await insertUser({ pointsStatus: "CLOSED" });

    const response = await addAdmin(browser, id, closed);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "ADMIN_TARGET_UNAVAILABLE" });
  });

  it("管理者でない利用者による非公開のパッケージへの追加は、404を返す", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createOwnedPackage(browser);
    const other = await signInAsNewUser();

    const response = await addAdmin(other.browser, id, other.userId);

    expect(response.status).toBe(404);
  });
});

describe("パッケージの管理者の解除", () => {
  it("自分の解除は退出とし、最後の管理者でも204を返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await createOwnedPackage(browser);

    const response = await removeAdmin(browser, id, userId);

    expect(response.status).toBe(204);
    expect(await adminRowsOf(id)).toEqual([]);
  });

  it("所属していないappAdminも、管理者を解除できる", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createOwnedPackage(browser);
    const other = await insertUser();
    await insertPackageAdminMember(id, other);
    const appAdmin = await signInAsAppAdmin();

    const response = await removeAdmin(appAdmin.browser, id, other);

    expect(response.status).toBe(204);
    expect(await adminRowsOf(id)).toHaveLength(1);
  });

  it("管理者でない利用者の指定は、404 RESOURCE_NOT_FOUND を返す", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createOwnedPackage(browser);
    const notAdmin = await insertUser();

    const response = await removeAdmin(browser, id, notAdmin);

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
  });
});
