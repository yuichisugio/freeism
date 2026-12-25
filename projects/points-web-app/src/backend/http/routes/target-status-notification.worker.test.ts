import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { D1EvaluationCriterionRepository } from "../../infrastructure/db/repositories/d1-evaluation-criterion-repository";
import { insertAutoDistributionSetting } from "../../test/support/auto-distribution";
import {
  createEvaluationCriterion,
  insertAdminMember,
  insertEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { notificationsOf } from "../../test/support/notifications";
import { signInAsNewUser } from "../../test/support/oauth-login";
import { insertPointAccount } from "../../test/support/point-ledger";
import { insertPackageAdminMember, insertPointPackage } from "../../test/support/point-packages";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser, removeAllAppAdmins } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 評価軸の更新を送る。
 */
function patchCriterion(browser: TestBrowser, id: string, body: unknown): Promise<Response> {
  return sendJson(browser, "PATCH", `/api/v1/evaluation-criteria/${id}`, body);
}

/**
 * パッケージの更新を送る。
 */
function patchPackage(browser: TestBrowser, id: string, body: unknown): Promise<Response> {
  return sendJson(browser, "PATCH", `/api/v1/point-packages/${id}`, body);
}

/**
 * 評価軸かパッケージの完全削除を送る。
 */
function deleteTarget(
  browser: TestBrowser,
  path: "evaluation-criteria" | "point-packages",
  id: string,
  expectedVersion: number,
): Promise<Response> {
  return browser.fetch(`/api/v1/${path}/${id}?expectedVersion=${expectedVersion}`, {
    method: "DELETE",
  });
}

/**
 * 本人の状態の変更の通知の、対象と`detail`を返す。
 */
async function statusChangesOf(userId: string) {
  return (await notificationsOf(userId))
    .filter(({ notificationType }) => notificationType === "TARGET_STATUS_CHANGE")
    .map(({ targets, detail, readAt }) => ({ targets, detail, readAt }));
}

/**
 * 子パッケージを割合1で入れる構成要素を作る。
 */
function packageOf(id: string) {
  return { type: "PACKAGE" as const, id, weight: 1 };
}

// --------------------------------------------------

/**
 * 評価軸の停止・再開・削除を、共同管理者と関係ユーザーへ通知することを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 */
describe("評価軸の状態の変更の通知", () => {
  it("利用状態の変更を、管理者と口座を持つ人へ非公開の軸の名前付きで通知し、退会済みとほかの人には通知しない", async () => {
    const { browser, userId: admin } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser, { name: "非公開の軸", isPublic: false });
    const holder = await insertUser({ banned: true });
    const closedHolder = await insertUser({ pointsStatus: "CLOSED" });
    const other = await insertUser();
    await insertPointAccount({ userId: holder, evaluationCriterionId: id, balance: "-1" });
    await insertPointAccount({ userId: closedHolder, evaluationCriterionId: id });

    const response = await patchCriterion(browser, id, { expectedVersion: 1, status: "ACTIVE" });

    expect(response.status).toBe(200);
    const expected = [
      {
        targets: [{ type: "EVALUATION_CRITERION", id, name: "非公開の軸" }],
        detail: { status: "ACTIVE" },
        readAt: null,
      },
    ];
    expect(await statusChangesOf(admin)).toEqual(expected);
    expect(await statusChangesOf(holder)).toEqual(expected);
    expect(await statusChangesOf(closedHolder)).toEqual([]);
    expect(await statusChangesOf(other)).toEqual([]);
  });

  it("同じ利用状態の指定と、利用状態以外の変更は通知しない", async () => {
    const { browser, userId: admin } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);

    await patchCriterion(browser, id, { expectedVersion: 1, status: "INACTIVE" });
    await patchCriterion(browser, id, { expectedVersion: 2, name: "新しい名前" });

    expect(await statusChangesOf(admin)).toEqual([]);
  });

  it("読んだ後に更新番号が変われば、409 VERSION_CONFLICT を返して通知しない", async () => {
    const { browser, userId: admin } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    vi.spyOn(D1EvaluationCriterionRepository.prototype, "find").mockImplementationOnce(
      async function (this: D1EvaluationCriterionRepository, ...args) {
        // 1回分の差し替えは呼び出しで使い切るため、同じメソッドの呼び出しは元の実装を通る。
        const criterion = await this.find(...args);
        await env.DB.prepare("UPDATE evaluation_criterion SET version = version + 1 WHERE id = ?")
          .bind(id)
          .run();
        return criterion;
      },
    );

    const response = await patchCriterion(browser, id, { expectedVersion: 1, status: "ACTIVE" });

    expect(response.status).toBe(409);
    expect(await statusChangesOf(admin)).toEqual([]);
  });

  it("完全削除を、削除する直前の管理者へ通知する", async () => {
    const { browser, userId: admin } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser, { name: "消す軸" });
    const coAdmin = await insertUser();
    await insertAdminMember(id, coAdmin);

    const response = await deleteTarget(browser, "evaluation-criteria", id, 1);

    expect(response.status).toBe(204);
    const expected = [
      {
        targets: [{ type: "EVALUATION_CRITERION", id, name: "消す軸" }],
        detail: { status: "DELETED" },
        readAt: null,
      },
    ];
    expect(await statusChangesOf(admin)).toEqual(expected);
    expect(await statusChangesOf(coAdmin)).toEqual(expected);
  });

  it("参照が残り 409 EVALUATION_CRITERION_IN_USE で拒否した削除は、通知しない", async () => {
    const { browser, userId: admin } = await signInAsNewUser();
    const id = await createEvaluationCriterion(browser);
    const other = await createEvaluationCriterion(browser);
    await env.DB.prepare(
      "INSERT INTO exchange_rate (source_evaluation_criterion_id, target_evaluation_criterion_id, multiplier, created_at, updated_at) VALUES (?, ?, '1', 0, 0)",
    )
      .bind(id, other)
      .run();

    const response = await deleteTarget(browser, "evaluation-criteria", id, 1);

    expect(response.status).toBe(409);
    expect(await statusChangesOf(admin)).toEqual([]);
  });
});

/**
 * パッケージの停止・再開・削除を、共同管理者と関係ユーザーへ通知することを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 */
describe("パッケージの状態の変更の通知", () => {
  it("停止を、管理者・現在の登録者・間接の親パッケージの管理者へ一度ずつ通知し、非公開の子の名前を親の管理者に見せない", async () => {
    const { browser, userId: admin } = await signInAsNewUser();
    const owner = await insertUser();
    const registrant = await insertUser();
    const grandParentAdmin = await insertUser();
    const criterionId = await insertEvaluationCriterion({ updatedByUserId: owner });
    const child = await insertPointPackage(owner, [
      { effectiveAt: 0, components: [{ type: "AXIS", id: criterionId, weight: 1 }] },
    ]);
    const parent = await insertPointPackage(owner, [
      { effectiveAt: 0, components: [packageOf(child)] },
    ]);
    const grandParent = await insertPointPackage(owner, [
      { effectiveAt: 0, components: [packageOf(parent)] },
    ]);
    await env.DB.prepare("UPDATE point_package SET name = '非公開の子', is_public = 0 WHERE id = ?")
      .bind(child)
      .run();
    await insertPackageAdminMember(child, admin);
    // 子の管理者が親の管理者を兼ねても、一度だけ通知する。
    await insertPackageAdminMember(parent, admin);
    await insertPackageAdminMember(grandParent, grandParentAdmin);
    await insertAutoDistributionSetting({
      userId: registrant,
      distributionValue: "10",
      targets: [{ pointPackageId: child, weight: 1 }],
      effectiveAt: 0,
    });

    const response = await patchPackage(browser, child, { expectedVersion: 1, status: "INACTIVE" });

    expect(response.status).toBe(200);
    const expected = (name: string | null) => [
      {
        targets: [{ type: "POINT_PACKAGE", id: child, name }],
        detail: { status: "INACTIVE" },
        readAt: null,
      },
    ];
    expect(await statusChangesOf(admin)).toEqual(expected("非公開の子"));
    expect(await statusChangesOf(registrant)).toEqual(expected(null));
    expect(await statusChangesOf(grandParentAdmin)).toEqual(expected(null));
    expect(await statusChangesOf(owner)).toEqual([]);
  });

  it("名前だけの変更は通知せず、完全削除は削除する直前の管理者へ通知する", async () => {
    const { browser, userId: admin } = await signInAsNewUser();
    const criterionId = await insertEvaluationCriterion({ updatedByUserId: admin });
    const id = await insertPointPackage(admin, [
      { effectiveAt: 0, components: [{ type: "AXIS", id: criterionId, weight: 1 }] },
    ]);
    await insertPackageAdminMember(id, admin);

    await patchPackage(browser, id, { expectedVersion: 1, name: "消すパッケージ" });
    const response = await deleteTarget(browser, "point-packages", id, 2);

    expect(response.status).toBe(204);
    expect(await statusChangesOf(admin)).toEqual([
      {
        targets: [{ type: "POINT_PACKAGE", id, name: "消すパッケージ" }],
        detail: { status: "DELETED" },
        readAt: null,
      },
    ]);
  });
});
