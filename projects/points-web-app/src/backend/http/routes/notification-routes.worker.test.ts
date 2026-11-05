import { describe, expect, it } from "vite-plus/test";

import { sendJson } from "../../test/support/evaluation-criteria";
import { insertNotification, notificationsOf } from "../../test/support/notifications";
import { signInAsNewUser } from "../../test/support/oauth-login";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser } from "../../test/support/user-rows";

/**
 * 本人の通知の一覧を取得する。
 */
function listNotifications(browser: TestBrowser, body: unknown = {}): Promise<Response> {
  return sendJson(browser, "QUERY", "/api/v1/me/notifications", body);
}

/**
 * 一覧の応答から、通知IDだけを並び順で返す。
 */
async function idsOf(response: Response): Promise<string[]> {
  const { data } = await response.json<{ data: { notificationId: string }[] }>();
  return data.map(({ notificationId }) => notificationId);
}

/**
 * 本人の通知の既読・未読を変える。
 */
function patchNotification(browser: TestBrowser, id: string, read: boolean): Promise<Response> {
  return sendJson(browser, "PATCH", `/api/v1/me/notifications/${id}`, { read });
}

/**
 * 本人の通知を削除する。
 */
function deleteNotification(browser: TestBrowser, id: string): Promise<Response> {
  return browser.fetch(`/api/v1/me/notifications/${id}`, { method: "DELETE" });
}

// --------------------------------------------------

/**
 * 本人の通知の一覧のページ・絞り込み・未読件数を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1menotifications
 */
describe("通知の一覧", () => {
  it("新しい順に20件ずつ返し、metaに絞り込みによらない未読の総数を入れる", async () => {
    const { browser, userId } = await signInAsNewUser();
    const ids: string[] = [];
    for (let index = 0; index < 21; index += 1) {
      ids.push(
        await insertNotification(userId, {
          notificationType: "ADMIN_ROLE_CHANGE",
          createdAt: 1_000 + index,
          readAt: index < 5 ? 2_000 : null,
        }),
      );
    }
    const newestFirst = ids.toReversed();

    const first = await listNotifications(browser);
    const second = await listNotifications(browser, { page: 2 });
    const read = await listNotifications(browser, { readFilter: "READ" });

    expect(first.status).toBe(200);
    const firstBody = await first.clone().json<{ meta: unknown }>();
    expect(firstBody.meta).toMatchObject({
      page: 1,
      pageSize: 20,
      hasPrevious: false,
      hasNext: true,
      unreadCount: 16,
    });
    expect(await idsOf(first)).toEqual(newestFirst.slice(0, 20));
    expect(await idsOf(second)).toEqual(newestFirst.slice(20));
    const readBody = await read.clone().json<{ meta: unknown }>();
    expect(readBody.meta).toMatchObject({ hasNext: false, unreadCount: 16 });
    expect(await idsOf(read)).toEqual(ids.slice(0, 5).toReversed());
  });

  it("未読と種類で絞り込み、各要素にタイトル・対象・内容・日時を返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const announcement = await insertNotification(userId, {
      notificationType: "ANNOUNCEMENT",
      content: { ja: { title: "件名", body: "本文" }, en: { title: "Title", body: "Body" } },
      createdAt: 3_000,
    });
    const pointResult = await insertNotification(userId, {
      notificationType: "POINT_RESULT",
      createdAt: 2_000,
    });
    await insertNotification(userId, { notificationType: "TARGET_STATUS_CHANGE", readAt: 1 });

    const response = await listNotifications(browser, {
      readFilter: "UNREAD",
      notificationTypes: ["ANNOUNCEMENT", "POINT_RESULT"],
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: [
        {
          notificationId: announcement,
          notificationType: "ANNOUNCEMENT",
          title: { ja: "件名", en: "Title" },
          targets: [{ type: "EVALUATION_CRITERION", id: "ec_test", name: "テストの対象" }],
          detail: null,
          readAt: null,
          createdAt: new Date(3_000).toISOString(),
        },
        {
          notificationId: pointResult,
          notificationType: "POINT_RESULT",
          title: null,
          detail: { operation: "TRANSFER", amounts: { ec_test: "1.5" } },
        },
      ],
      meta: { unreadCount: 2 },
    });
  });

  it.each([
    ["重複した種類", { notificationTypes: ["POINT_RESULT", "POINT_RESULT"] }],
    ["空の種類", { notificationTypes: [] }],
    ["空白だけの検索語", { q: "   " }],
    ["101文字の検索語", { q: "あ".repeat(101) }],
    ["0ページ", { page: 0 }],
  ])("%sは、422 VALIDATION_FAILED で拒否する", async (_, body) => {
    const { browser } = await signInAsNewUser();

    const response = await listNotifications(browser, body);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });
});

/**
 * 検索語で、お知らせの件名・本文と対象名だけを部分一致で検索することを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知の具体例と確認事項
 */
describe("通知の検索", () => {
  /**
   * 件名・本文・対象名がそれぞれ違う通知を用意し、ログインした本人と通知IDを返す。
   */
  async function seedSearchTargets() {
    const login = await signInAsNewUser();
    const seeded = {
      title: await insertNotification(login.userId, {
        notificationType: "ANNOUNCEMENT",
        content: { ja: { title: "定期保守の予定", body: "停止します" } },
        targetName: null,
        createdAt: 4_000,
      }),
      body: await insertNotification(login.userId, {
        notificationType: "ANNOUNCEMENT",
        content: { en: { title: "Notice", body: "Scheduled MAINTENANCE window" } },
        targetName: null,
        createdAt: 3_000,
      }),
      percent: await insertNotification(login.userId, {
        notificationType: "TARGET_STATUS_CHANGE",
        targetName: "達成率100%の軸",
        createdAt: 2_000,
      }),
      underscore: await insertNotification(login.userId, {
        notificationType: "POINT_RESULT",
        targetName: "snake_case",
        createdAt: 1_000,
      }),
    };
    return { ...login, seeded };
  }

  it("日本語の2文字で件名を、英字の大小を問わず本文を検索する", async () => {
    const { browser, seeded } = await seedSearchTargets();

    expect(await idsOf(await listNotifications(browser, { q: "保守" }))).toEqual([seeded.title]);
    expect(await idsOf(await listNotifications(browser, { q: " maintenance " }))).toEqual([
      seeded.body,
    ]);
  });

  it("検索語の%と_は、その文字として対象名と照合する", async () => {
    const { browser, seeded } = await seedSearchTargets();

    expect(await idsOf(await listNotifications(browser, { q: "%" }))).toEqual([seeded.percent]);
    expect(await idsOf(await listNotifications(browser, { q: "_" }))).toEqual([seeded.underscore]);
  });

  it("JSONのキー名・種類・ID・自動通知の決まった文言には一致させない", async () => {
    const { browser } = await seedSearchTargets();

    for (const q of ["title", "body", "name", "targets", "ec_test", "TRANSFER", "INACTIVE"]) {
      expect(await idsOf(await listNotifications(browser, { q })), q).toEqual([]);
    }
  });

  it("他人の通知は検索結果に出さない", async () => {
    const { browser } = await signInAsNewUser();
    const other = await insertUser();
    await insertNotification(other, {
      notificationType: "TARGET_STATUS_CHANGE",
      targetName: "他人だけの対象",
    });

    const response = await listNotifications(browser, { q: "他人だけ" });

    expect(await idsOf(response)).toEqual([]);
  });
});

/**
 * 本人の通知の詳細・既読と未読・すべて既読・削除を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1menotificationsnotificationid
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1menotificationsnotificationid
 */
describe("通知の詳細と既読", () => {
  it("詳細はお知らせの本文を返し、既読にしない", async () => {
    const { browser, userId } = await signInAsNewUser();
    const content = { ja: { title: "件名", body: "1行目\n2行目" } };
    const id = await insertNotification(userId, { notificationType: "ANNOUNCEMENT", content });

    const response = await sendJson(browser, "QUERY", `/api/v1/me/notifications/${id}`, {});

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { notificationId: id, title: { ja: "件名" }, content, readAt: null },
    });
    expect((await notificationsOf(userId))[0]).toMatchObject({ readAt: null });
  });

  it("既読にした日時を、もう一度既読にしても保ち、未読に戻すと消す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await insertNotification(userId, { notificationType: "ADMIN_ROLE_CHANGE" });
    await insertNotification(userId, { notificationType: "ADMIN_ROLE_CHANGE" });

    const read = await patchNotification(browser, id, true);
    const { data: first } = await read.json<{ data: { readAt: string } }>();
    const again = await patchNotification(browser, id, true);
    const unread = await patchNotification(browser, id, false);

    expect(read.status).toBe(200);
    expect(first).toEqual({ notificationId: id, readAt: expect.any(String), unreadCount: 1 });
    expect(await again.json()).toMatchObject({ data: { readAt: first.readAt, unreadCount: 1 } });
    expect(await unread.json()).toMatchObject({ data: { readAt: null, unreadCount: 2 } });
  });

  it("すべて既読は本人の未読だけを既読にし、未読の総数を返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const other = await insertUser();
    await insertNotification(userId, {
      notificationType: "ADMIN_ROLE_CHANGE",
      readAt: 1,
      createdAt: 1,
    });
    await insertNotification(userId, { notificationType: "POINT_RESULT", createdAt: 2 });
    await insertNotification(other, { notificationType: "POINT_RESULT" });

    const response = await sendJson(browser, "POST", "/api/v1/me/notifications/read-all", {});

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { unreadCount: 0 } });
    expect((await notificationsOf(userId)).map(({ readAt }) => readAt)).toEqual([
      1,
      expect.any(Number),
    ]);
    expect(await notificationsOf(other)).toMatchObject([{ readAt: null }]);
  });

  it("本人の通知を削除して204を返し、削除済みの通知は404にする", async () => {
    const { browser, userId } = await signInAsNewUser();
    const id = await insertNotification(userId, { notificationType: "TARGET_STATUS_CHANGE" });

    const deleted = await deleteNotification(browser, id);
    const again = await deleteNotification(browser, id);

    expect(deleted.status).toBe(204);
    expect(again.status).toBe(404);
    expect(await again.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    expect(await notificationsOf(userId)).toEqual([]);
  });

  it("他人の通知と存在しない通知は、詳細・既読・削除のどれも404にし、変えない", async () => {
    const { browser } = await signInAsNewUser();
    const other = await insertUser();
    const othersId = await insertNotification(other, { notificationType: "ADMIN_ROLE_CHANGE" });

    for (const id of [othersId, "ntf_unknown"]) {
      const responses = [
        await sendJson(browser, "QUERY", `/api/v1/me/notifications/${id}`, {}),
        await patchNotification(browser, id, true),
        await deleteNotification(browser, id),
      ];
      for (const response of responses) {
        expect(response.status).toBe(404);
        expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
      }
    }
    expect(await notificationsOf(other)).toMatchObject([
      { notificationId: othersId, readAt: null },
    ]);
  });
});
