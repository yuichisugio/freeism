import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { insertAutoDistributionSetting } from "../../test/support/auto-distribution";
import {
  createEvaluationCriterion,
  insertAdminMember,
  insertEvaluationCriterion,
  sendJson,
} from "../../test/support/evaluation-criteria";
import { notificationsOf } from "../../test/support/notifications";
import { insertOAuthClient, insertOAuthConsent } from "../../test/support/oauth-clients";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import { insertPointAccount } from "../../test/support/point-ledger";
import { insertPackageAdminMember, insertPointPackage } from "../../test/support/point-packages";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser, removeAllAppAdmins } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

const CONTENT = { ja: { title: "お知らせ", body: "本文です" } };

let idempotencyKeyCount = 0;

/**
 * お知らせの確認を送る。
 */
function preview(browser: TestBrowser, body: unknown): Promise<Response> {
  return sendJson(browser, "QUERY", "/api/v1/announcements/preview", body);
}

/**
 * お知らせの送信を、指定しなければ毎回違う`Idempotency-Key`で送る。
 */
function send(
  browser: TestBrowser,
  body: unknown,
  idempotencyKey = `announcement-key-${(idempotencyKeyCount += 1)}`,
): Promise<Response> {
  return sendJson(browser, "POST", "/api/v1/announcements", body, {
    "idempotency-key": idempotencyKey,
  });
}

/**
 * 確認した内容で送信する本文を作る。
 */
async function confirmedBodyOf(browser: TestBrowser, body: Record<string, unknown>) {
  const response = await preview(browser, body);
  const { data } = await response.json<{ data: { validationHash: string } }>();
  return { ...body, validationHash: data.validationHash };
}

/**
 * 本人のお知らせの通知の、お知らせのIDの代わりに対象を返す。
 */
async function announcementsOf(userId: string) {
  return (await notificationsOf(userId))
    .filter(({ notificationType }) => notificationType === "ANNOUNCEMENT")
    .map(({ targets }) => targets);
}

/**
 * 対象のお知らせの行の件数をD1から読む。
 */
async function announcementCountOf(targetId: string): Promise<number> {
  const count = await env.DB.prepare(
    "SELECT count(*) AS count FROM announcement WHERE target_id = ?",
  )
    .bind(targetId)
    .first<number>("count");
  return count!;
}

/**
 * 管理者・口座の保有者・退会済みとログイン停止中の保有者を持つ非公開の評価軸を用意する。
 * 管理者自身も口座を持ち、重複して数えないことを確かめるために使う。
 */
async function seedCriterion() {
  const { browser, userId: admin } = await signInAsNewUser();
  const id = await createEvaluationCriterion(browser, { name: "非公開の軸", isPublic: false });
  const coAdmin = await insertUser();
  await insertAdminMember(id, coAdmin);
  const holder = await insertUser({ banned: true });
  const closedHolder = await insertUser({ pointsStatus: "CLOSED" });
  for (const userId of [admin, holder, closedHolder]) {
    await insertPointAccount({ userId, evaluationCriterionId: id });
  }
  return { browser, admin, coAdmin, holder, id };
}

/**
 * 2人の管理者と、管理者自身・ログイン停止中・退会済みの利用者の同意を持つOAuthクライアントを用意する。
 * 同意はTokenを持たない（期限切れのTokenだけが残る同意と同じ）。
 */
async function seedOAuthClient(admin: string) {
  const coAdmin = await insertUser();
  const id = await insertOAuthClient({ adminUserIds: [admin, coAdmin], name: "連携アプリ" });
  const consenter = await insertUser({ banned: true });
  const closedConsenter = await insertUser({ pointsStatus: "CLOSED" });
  for (const userId of [admin, consenter, closedConsenter]) {
    await insertOAuthConsent(id, userId);
  }
  return { coAdmin, consenter, closedConsenter, id };
}

// --------------------------------------------------

/**
 * お知らせの確認の権限・受信者の人数・入力の検査を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1announcementspreview
 */
describe("お知らせの確認", () => {
  it.each([
    ["CO_ADMINS", 2],
    ["RELATED_USERS", 2],
    ["BOTH", 3],
  ])(
    "評価軸の%sは、重複・退会済みを除き、ログイン停止中を含めて%i人と数える",
    async (audience, count) => {
      const { browser, id } = await seedCriterion();

      const response = await preview(browser, {
        targetType: "EVALUATION_CRITERION",
        targetId: id,
        audience,
        content: CONTENT,
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        data: {
          targetName: "非公開の軸",
          recipientCount: count,
          validationHash: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
      });
    },
  );

  it.each([
    ["CO_ADMINS", 2],
    ["RELATED_USERS", 2],
    ["BOTH", 3],
  ])(
    "OAuthクライアントの%sは、管理者と同意の残る利用者から、重複・退会済みを除き、ログイン停止中を含めて%i人と数え、対象名をクライアント名にする",
    async (audience, count) => {
      const { browser, userId: admin } = await signInAsNewUser();
      const { id } = await seedOAuthClient(admin);

      const response = await preview(browser, {
        targetType: "OAUTH_CLIENT",
        targetId: id,
        audience,
        content: CONTENT,
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        data: { targetName: "連携アプリ", recipientCount: count },
      });
    },
  );

  it("アプリ全体は、appAdminだけが確認でき、共同管理者はappAdminの人数とする", async () => {
    const { browser } = await signInAsAppAdmin();
    await insertUser({ role: "appAdmin" });
    const { browser: user } = await signInAsNewUser();
    const body = { targetType: "APP", audience: "CO_ADMINS", content: CONTENT };

    const allowed = await preview(browser, body);
    const denied = await preview(user, body);

    expect(await allowed.json()).toMatchObject({ data: { targetName: null, recipientCount: 2 } });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("管理できない公開の対象とOAuthクライアントは403、非公開・存在しない対象は404にする", async () => {
    const { userId: owner } = await signInAsNewUser();
    const { browser, userId: consenter } = await signInAsNewUser();
    const publicId = await insertEvaluationCriterion({ updatedByUserId: owner });
    const privateId = await insertEvaluationCriterion({ isPublic: false, updatedByUserId: owner });
    const clientId = await insertOAuthClient({ adminUserIds: [owner] });
    await insertOAuthConsent(clientId, consenter);
    const request = (targetType: string, targetId: string) =>
      preview(browser, { targetType, targetId, audience: "BOTH", content: CONTENT });

    for (const [targetType, targetId] of [
      ["EVALUATION_CRITERION", publicId],
      ["OAUTH_CLIENT", clientId],
    ] as const) {
      const forbidden = await request(targetType, targetId);
      expect(forbidden.status).toBe(403);
      expect(await forbidden.json()).toMatchObject({ code: "PERMISSION_DENIED" });
    }
    for (const [targetType, targetId] of [
      ["EVALUATION_CRITERION", privateId],
      ["EVALUATION_CRITERION", "unknown"],
      ["POINT_PACKAGE", "unknown"],
      ["OAUTH_CLIENT", "unknown"],
    ] as const) {
      const response = await request(targetType, targetId);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    }
  });

  it.each([
    ["アプリ全体へのID", { targetType: "APP", targetId: "app" }],
    ["評価軸のIDの省略", { targetType: "EVALUATION_CRITERION" }],
    ["言語のない本文", { targetType: "APP", content: {} }],
    ["本文のない言語", { targetType: "APP", content: { en: { title: "Title" } } }],
  ])("%sは、422 VALIDATION_FAILED で拒否する", async (_, override) => {
    const { browser } = await signInAsAppAdmin();

    const response = await preview(browser, {
      audience: "BOTH",
      content: CONTENT,
      ...override,
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });
});

/**
 * お知らせの送信が、確認した受信者へ1件ずつ通知を保存し、確認内容の変更と再送を扱うことを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1announcements
 */
describe("お知らせの送信", () => {
  it("確認した受信者それぞれへ通知を1件保存し、201と送信の結果を返す", async () => {
    const { browser, admin, coAdmin, holder, id } = await seedCriterion();
    const body = await confirmedBodyOf(browser, {
      targetType: "EVALUATION_CRITERION",
      targetId: id,
      audience: "BOTH",
      content: { ja: { title: "お知らせ", body: "1行目\r\n2行目" } },
    });

    const response = await send(browser, body);

    expect(response.status).toBe(201);
    const { data } = await response.json<{
      data: { announcementId: string; recipientCount: number; createdAt: string };
    }>();
    expect(data).toEqual({
      announcementId: expect.stringMatching(/^ann_/),
      recipientCount: 3,
      createdAt: expect.any(String),
    });
    for (const userId of [admin, coAdmin, holder]) {
      expect(await announcementsOf(userId)).toEqual([
        [{ type: "EVALUATION_CRITERION", id, name: "非公開の軸" }],
      ]);
    }
    const detail = await sendJson(
      browser,
      "QUERY",
      `/api/v1/me/notifications/${(await notificationsOf(admin))[0]!.notificationId}`,
      {},
    );
    expect(await detail.json()).toMatchObject({
      data: { content: { ja: { title: "お知らせ", body: "1行目\n2行目" } } },
    });
  });

  it("非公開のパッケージの登録者には、名前を入れずに届ける", async () => {
    const { browser, userId: admin } = await signInAsAppAdmin();
    const packageId = await insertPointPackage(admin, [{ effectiveAt: 0, components: [] }]);
    await env.DB.prepare("UPDATE point_package SET is_public = 0, name = '非公開の箱' WHERE id = ?")
      .bind(packageId)
      .run();
    const packageAdmin = await insertUser();
    await insertPackageAdminMember(packageId, packageAdmin);
    const registrant = await insertUser();
    await insertAutoDistributionSetting({
      userId: registrant,
      distributionValue: "10",
      targets: [{ pointPackageId: packageId, weight: 1 }],
      effectiveAt: 0,
    });
    const body = await confirmedBodyOf(browser, {
      targetType: "POINT_PACKAGE",
      targetId: packageId,
      audience: "BOTH",
      content: CONTENT,
    });

    const response = await send(browser, body);

    expect(response.status).toBe(201);
    expect(await announcementsOf(packageAdmin)).toEqual([
      [{ type: "POINT_PACKAGE", id: packageId, name: "非公開の箱" }],
    ]);
    expect(await announcementsOf(registrant)).toEqual([
      [{ type: "POINT_PACKAGE", id: packageId, name: null }],
    ]);
  });

  it("アプリ全体の関係ユーザーには、利用中の利用者へ届け、退会済みには届けない", async () => {
    const { browser } = await signInAsAppAdmin();
    const member = await insertUser();
    const closedMember = await insertUser({ pointsStatus: "CLOSED" });
    const body = await confirmedBodyOf(browser, {
      targetType: "APP",
      audience: "RELATED_USERS",
      content: CONTENT,
    });

    const response = await send(browser, body);

    expect(response.status).toBe(201);
    expect(await announcementsOf(member)).toEqual([[{ type: "APP", id: null, name: null }]]);
    expect(await announcementsOf(closedMember)).toEqual([]);
  });

  it("appAdminは管理者でないOAuthクライアントにも送信でき、管理者と同意の残る利用者へクライアント名を付けて届ける", async () => {
    const { browser, userId: appAdmin } = await signInAsAppAdmin();
    const admin = await insertUser();
    const { coAdmin, consenter, closedConsenter, id } = await seedOAuthClient(admin);
    const body = await confirmedBodyOf(browser, {
      targetType: "OAUTH_CLIENT",
      targetId: id,
      audience: "BOTH",
      content: CONTENT,
    });

    const response = await send(browser, body);
    const listed = await sendJson(browser, "QUERY", "/api/v1/announcements", {
      targetType: "OAUTH_CLIENT",
      targetId: id,
    });

    expect(response.status).toBe(201);
    const { data } = await response.json<{
      data: { announcementId: string; recipientCount: number };
    }>();
    expect(data.recipientCount).toBe(3);
    for (const userId of [admin, coAdmin, consenter]) {
      expect(await announcementsOf(userId)).toEqual([
        [{ type: "OAUTH_CLIENT", id, name: "連携アプリ" }],
      ]);
    }
    for (const userId of [closedConsenter, appAdmin]) {
      expect(await announcementsOf(userId)).toEqual([]);
    }
    expect(listed.status).toBe(200);
    expect(await listed.json()).toMatchObject({
      data: [{ announcementId: data.announcementId, senderUserId: appAdmin, recipientCount: 3 }],
    });
  });

  it("OAuthクライアントの確認の後に同意する人が増えれば、409 CONFIRMATION_CHANGED で拒否し、何も保存しない", async () => {
    const { browser, userId: admin } = await signInAsNewUser();
    const { id } = await seedOAuthClient(admin);
    const body = await confirmedBodyOf(browser, {
      targetType: "OAUTH_CLIENT",
      targetId: id,
      audience: "RELATED_USERS",
      content: CONTENT,
    });
    await insertOAuthConsent(id, await insertUser());

    const response = await send(browser, body);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "CONFIRMATION_CHANGED" });
    expect(await announcementCountOf(id)).toBe(0);
    expect(await announcementsOf(admin)).toEqual([]);
  });

  it("確認値が違えば、409 CONFIRMATION_CHANGED で拒否し、何も保存しない", async () => {
    const { browser, admin, id } = await seedCriterion();
    const body = await confirmedBodyOf(browser, {
      targetType: "EVALUATION_CRITERION",
      targetId: id,
      audience: "BOTH",
      content: CONTENT,
    });

    const response = await send(browser, {
      ...body,
      content: { ja: { title: "お知らせ", body: "変えた本文" } },
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "CONFIRMATION_CHANGED" });
    expect(await announcementCountOf(id)).toBe(0);
    expect(await announcementsOf(admin)).toEqual([]);
  });

  it("確認の後に受信者の人数が変われば、409 CONFIRMATION_CHANGED で拒否し、何も保存しない", async () => {
    const { browser, admin, id } = await seedCriterion();
    const body = await confirmedBodyOf(browser, {
      targetType: "EVALUATION_CRITERION",
      targetId: id,
      audience: "BOTH",
      content: CONTENT,
    });
    await insertPointAccount({ userId: await insertUser(), evaluationCriterionId: id });

    const response = await send(browser, body);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "CONFIRMATION_CHANGED" });
    expect(await announcementCountOf(id)).toBe(0);
    expect(await announcementsOf(admin)).toEqual([]);
  });

  it("同じキーの再送には同じ結果を返し、通知を重ねない", async () => {
    const { browser, admin, id } = await seedCriterion();
    const body = await confirmedBodyOf(browser, {
      targetType: "EVALUATION_CRITERION",
      targetId: id,
      audience: "CO_ADMINS",
      content: CONTENT,
    });

    const first = await send(browser, body, "resend-key");
    const second = await send(browser, body, "resend-key");

    expect(second.status).toBe(201);
    expect(await second.json()).toMatchObject({
      data: (await first.json<{ data: object }>()).data,
    });
    expect(await announcementCountOf(id)).toBe(1);
    expect(await announcementsOf(admin)).toHaveLength(1);
  });

  it("Idempotency-Keyがなければ、400 IDEMPOTENCY_KEY_REQUIRED で拒否する", async () => {
    const { browser, id } = await seedCriterion();
    const body = await confirmedBodyOf(browser, {
      targetType: "EVALUATION_CRITERION",
      targetId: id,
      audience: "BOTH",
      content: CONTENT,
    });

    const response = await sendJson(browser, "POST", "/api/v1/announcements", body);

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REQUIRED" });
  });
});

/**
 * 送信済みのお知らせの一覧の権限と並びを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1announcements
 */
describe("送信済みのお知らせの一覧", () => {
  it("対象の送信済みのお知らせを新しい順に返し、管理できない公開の対象は403にする", async () => {
    const { browser, admin, id } = await seedCriterion();
    const sent: string[] = [];
    for (const title of ["1通目", "2通目"]) {
      const body = await confirmedBodyOf(browser, {
        targetType: "EVALUATION_CRITERION",
        targetId: id,
        audience: "CO_ADMINS",
        content: { en: { title, body: "body" } },
      });
      const response = await send(browser, body);
      sent.push((await response.json<{ data: { announcementId: string } }>()).data.announcementId);
    }
    await env.DB.prepare("UPDATE evaluation_criterion SET is_public = 1 WHERE id = ?")
      .bind(id)
      .run();
    const { browser: stranger } = await signInAsNewUser();
    const request = { targetType: "EVALUATION_CRITERION", targetId: id };

    const response = await sendJson(browser, "QUERY", "/api/v1/announcements", request);
    const denied = await sendJson(stranger, "QUERY", "/api/v1/announcements", request);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: [
        {
          announcementId: sent[1],
          audience: "CO_ADMINS",
          content: { en: { title: "2通目", body: "body" } },
          senderUserId: admin,
          recipientCount: 2,
          createdAt: expect.any(String),
        },
        { announcementId: sent[0] },
      ],
      meta: { page: 1, pageSize: 20, hasNext: false },
    });
    expect(denied.status).toBe(403);
  });
});
