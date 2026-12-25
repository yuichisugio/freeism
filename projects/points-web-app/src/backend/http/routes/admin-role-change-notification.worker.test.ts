import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  createEvaluationCriterion,
  insertAdminMember,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { notificationsOf } from "../../test/support/notifications";
import { authorizeDpopAccess, routeAppOriginToWorker } from "../../test/support/oauth-clients";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import {
  axisOf,
  createPointPackage,
  insertPackageAdminMember,
} from "../../test/support/point-packages";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser, removeAllAppAdmins } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

/**
 * 本人の管理者の変更の通知の、対象と`detail`を返す。
 */
async function roleChangesOf(userId: string) {
  return (await notificationsOf(userId))
    .filter(({ notificationType }) => notificationType === "ADMIN_ROLE_CHANGE")
    .map(({ targets, detail }) => ({ targets, detail }));
}

/**
 * 評価軸かパッケージの管理者の追加を送る。
 */
function addAdmin(browser: TestBrowser, path: string, userId: string): Promise<Response> {
  return sendJson(browser, "POST", `/api/v1/${path}/admins`, { userId });
}

/**
 * 評価軸かパッケージの管理者の解除を送る。
 */
function removeAdmin(browser: TestBrowser, path: string, userId: string): Promise<Response> {
  return browser.fetch(`/api/v1/${path}/admins/${userId}`, { method: "DELETE" });
}

/**
 * 全体管理者の付与・解除を送る。
 */
function setRole(browser: TestBrowser, userId: string, role: string): Promise<Response> {
  return browser.postJson("/api/auth/admin/set-role", { userId, role });
}

// --------------------------------------------------

/**
 * 評価軸・パッケージの管理者の追加・解除を、変更された本人へ通知することを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 */
describe("評価軸・パッケージの管理者の変更の通知", () => {
  it("非公開の評価軸の追加では名前付きで通知し、解除では名前を入れずに通知する", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser, { name: "非公開の軸", isPublic: false });
    const target = await insertUser();
    const path = `evaluation-criteria/${id}`;

    expect((await addAdmin(browser, path, target)).status).toBe(201);
    expect((await removeAdmin(browser, path, target)).status).toBe(204);

    expect(await roleChangesOf(target)).toEqual([
      {
        targets: [{ type: "EVALUATION_CRITERION", id, name: "非公開の軸" }],
        detail: { change: "ADDED" },
      },
      {
        targets: [{ type: "EVALUATION_CRITERION", id, name: null }],
        detail: { change: "REMOVED" },
      },
    ]);
  });

  it("既に管理者の利用者の追加は通知しない", async () => {
    const { browser } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const existing = await insertUser();
    await insertAdminMember(id, existing);

    const response = await addAdmin(browser, `evaluation-criteria/${id}`, existing);

    expect(response.status).toBe(200);
    expect(await roleChangesOf(existing)).toEqual([]);
  });

  it("公開のパッケージの追加と、本人の退出を通知する", async () => {
    const { browser, userId } = await signInAsNewUser();
    const criterionId = await createEvaluationCriterion(browser);
    const id = await createPointPackage(browser, [axisOf(criterionId)], {
      name: "公開の箱",
      isPublic: true,
    });
    const target = await insertUser();
    const path = `point-packages/${id}`;
    await insertPackageAdminMember(id, await insertUser());

    expect((await addAdmin(browser, path, target)).status).toBe(201);
    expect((await removeAdmin(browser, path, userId)).status).toBe(204);

    const expectedTargets = [{ type: "POINT_PACKAGE", id, name: "公開の箱" }];
    expect(await roleChangesOf(target)).toEqual([
      { targets: expectedTargets, detail: { change: "ADDED" } },
    ]);
    expect(await roleChangesOf(userId)).toEqual([
      { targets: expectedTargets, detail: { change: "REMOVED" } },
    ]);
  });
});

/**
 * `points:admin`のOAuth認証でも、評価軸・パッケージの管理者を解除・退出し、本人へ通知することを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
describe("OAuth認証による管理者の解除の通知", () => {
  beforeEach(() => {
    // Workerが自分の`/api/auth/jwks`を取りに行く要求を、テスト用の入口へ回す。
    routeAppOriginToWorker();
  });

  it("評価軸の別の管理者を解除し、解除された本人へ通知する", async () => {
    const owner = await signInAsNewUser();
    const id = await createEvaluationCriterion(owner.browser);
    const target = await insertUser();
    await insertAdminMember(id, target);
    const { api } = await authorizeDpopAccess("openid points:admin", owner);

    expect((await removeAdmin(api, `evaluation-criteria/${id}`, target)).status).toBe(204);

    expect((await roleChangesOf(target)).map(({ detail }) => detail)).toEqual([
      { change: "REMOVED" },
    ]);
  });

  it("パッケージから本人が退出し、本人へ通知する", async () => {
    const owner = await signInAsNewUser();
    const criterionId = await createEvaluationCriterion(owner.browser);
    const id = await createPointPackage(owner.browser, [axisOf(criterionId)]);
    await insertPackageAdminMember(id, await insertUser());
    const { api } = await authorizeDpopAccess("openid points:admin", owner);

    expect((await removeAdmin(api, `point-packages/${id}`, owner.userId)).status).toBe(204);

    expect((await roleChangesOf(owner.userId)).map(({ detail }) => detail)).toEqual([
      { change: "REMOVED" },
    ]);
  });
});

/**
 * 全体管理者の付与・解除を、変更された本人へ通知することを確かめる。
 */
describe("全体管理者の変更の通知", () => {
  const appTarget = [{ type: "APP", id: null, name: null }];

  it("付与と解除を通知する", async () => {
    const { browser } = await signInAsAppAdmin();
    const target = await insertUser();

    expect((await setRole(browser, target, "appAdmin")).status).toBe(200);
    expect((await setRole(browser, target, "user")).status).toBe(200);

    expect(await roleChangesOf(target)).toEqual([
      { targets: appTarget, detail: { change: "ADDED" } },
      { targets: appTarget, detail: { change: "REMOVED" } },
    ]);
  });

  it("ロールが変わらない指定と、拒否した変更は通知しない", async () => {
    const { browser } = await signInAsAppAdmin();
    const appAdmin = await insertUser({ role: "appAdmin" });
    const user = await insertUser();
    const closed = await insertUser({ pointsStatus: "CLOSED" });

    expect((await setRole(browser, appAdmin, "appAdmin")).status).toBe(200);
    expect((await setRole(browser, user, "user")).status).toBe(200);
    expect((await setRole(browser, closed, "appAdmin")).status).toBe(409);

    for (const userId of [appAdmin, user, closed]) {
      expect(await roleChangesOf(userId)).toEqual([]);
    }
  });
});
