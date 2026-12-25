import BigNumber from "bignumber.js";
import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import type {
  Notification,
  NotificationDetail,
  NotificationReadState,
  UnreadNotifications,
} from "../../../shared/contracts/notifications.ts";
import type { PageResponse } from "../../../shared/contracts/responses.ts";
import { auction } from "../../infrastructure/db/schema/auction.ts";
import {
  announcement,
  type AnnouncementContent,
  notification,
  type NotificationTarget,
} from "../../infrastructure/db/schema/notification.ts";
import { createSignedInUser } from "../../test/support/auth.ts";
import {
  announcementFactory,
  auctionFactory,
  notificationFactory,
  pointsConnectionFactory,
} from "../../test/support/factories.ts";
import { createBuyNowSettlement, createClosingSettlement } from "../../test/support/settlements.ts";

/**
 * 本人の通知のAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 */

const db = drizzle(env.DB);

type NotificationType = Notification["notificationType"];
type User = Awaited<ReturnType<typeof createSignedInUser>>;

function send(method: string, path: string, body: object | undefined, headers?: Headers) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Origin", env.APP_ORIGIN);
  if (body) requestHeaders.set("Content-Type", "application/json");
  return exports.default.fetch(
    new Request(`${env.APP_ORIGIN}/api/v1/me/notifications${path}`, {
      method,
      headers: requestHeaders,
      ...(body && { body: JSON.stringify(body) }),
    }),
  );
}

async function listNotifications({ headers }: User, body: object = {}) {
  const response = await send("QUERY", "", body, headers);
  expect(response.status).toBe(200);
  return response.json<PageResponse<Notification, UnreadNotifications>>();
}

/** 条件に合う通知のIDを、返された順に並べる。 */
async function searchIds(user: User, body: object) {
  const { data } = await listNotifications(user, body);
  return data.map(({ notificationId }) => notificationId);
}

async function getNotification(notificationId: string, { headers }: User) {
  const response = await send("QUERY", `/${notificationId}`, {}, headers);
  expect(response.status).toBe(200);
  return (await response.json<{ data: NotificationDetail }>()).data;
}

async function updateNotification(notificationId: string, read: boolean, { headers }: User) {
  const response = await send("PATCH", `/${notificationId}`, { read }, headers);
  expect(response.status).toBe(200);
  return (await response.json<{ data: NotificationReadState }>()).data;
}

/** 自動通知を作り、IDを返す。 */
async function notify(
  { userId }: User,
  notificationType: NotificationType,
  target: NotificationTarget,
  overrides: Partial<typeof notification.$inferInsert> = {},
) {
  const { id } = await notificationFactory.create({
    recipientUserId: userId,
    notificationType,
    target,
    ...overrides,
  });
  return id;
}

/** お知らせを1件送ったときと同じ行を作り、通知のIDを返す。 */
async function announce(
  recipient: User,
  content: AnnouncementContent,
  overrides: Partial<typeof notification.$inferInsert> = {},
) {
  const { id: announcementId } = await announcementFactory.create({
    content,
    senderUserId: recipient.userId,
  });
  return notify(recipient, "ANNOUNCEMENT", {}, { announcementId, target: null, ...overrides });
}

// --------------------------------------------------

describe("listNotifications", () => {
  it("お知らせのタイトルと、種類ごとの対象・表示する名前を返し、価格と数量を返さない", async () => {
    const {
      auctionId,
      settlementId,
      users: { winner },
    } = await createClosingSettlement("SETTLED");
    const { pointsConnectionId } = winner;
    const auctionTitle = "手作りの棚";
    const expected: [NotificationType, NotificationTarget, object][] = [
      ["BID_OUTBID", { auctionId }, { auctionTitle }],
      ["AUTO_BID_LIMIT_REACHED", { auctionId }, { auctionTitle }],
      ["AUCTION_CLOSED", { auctionId }, { auctionTitle }],
      ["AUCTION_LOST", { auctionId }, { auctionTitle }],
      ["AUCTION_CANCELLED", { auctionId }, { auctionTitle }],
      ["AUCTION_WON", { settlementId }, { auctionTitle }],
      ["BUY_NOW_SETTLED", { settlementId }, { auctionTitle }],
      ["AUCTION_SETTLED", { settlementId }, { auctionTitle }],
      ["BUY_NOW_FAILED", { settlementId }, { auctionTitle }],
      ["SETTLEMENT_FAILED", { settlementId }, { auctionTitle }],
      ["SETTLEMENT_FAILED", { auctionId }, { auctionTitle }],
      ["REVIEW_RECEIVED", { settlementId, winnerUserId: winner.userId }, { auctionTitle }],
      [
        "POINTS_REAUTH_REQUIRED",
        { pointsConnectionId },
        { providerDisplayName: env.POINTS_PROVIDERS[0]!.displayName },
      ],
    ];
    const receivedAt = new Date("2026-12-01T00:00:00.000Z");
    const announcementId = await announce(
      winner,
      { ja: { title: "停止のお知らせ", body: "本文" } },
      { createdAt: receivedAt, readAt: new Date("2026-12-02T00:00:00.000Z") },
    );
    for (const [type, target] of expected) await notify(winner, type, target);

    const { data, meta } = await listNotifications(winner);

    expect(
      data.map(({ notificationType, target, detail }) => [notificationType, target, detail]),
    ).toEqual([...expected.toReversed(), ["ANNOUNCEMENT", null, null]]);
    expect(data.at(-1)).toEqual({
      notificationId: announcementId,
      notificationType: "ANNOUNCEMENT",
      title: { ja: "停止のお知らせ" },
      target: null,
      detail: null,
      readAt: "2026-12-02T00:00:00.000Z",
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    expect(data[0]).toMatchObject({ title: null, readAt: null });
    expect(meta).toEqual({
      requestId: expect.stringMatching(/^req_/),
      page: 1,
      pageSize: 20,
      hasPrevious: false,
      hasNext: false,
      unreadCount: expected.length,
    });
  });

  it("本人の通知だけを新しい順に20件ずつ返し、受信日時を更新した通知を先頭にする", async () => {
    const [viewer, other] = await Promise.all([createSignedInUser(), createSignedInUser()]);
    const { id: auctionId } = await auctionFactory.create({ sellerUserId: other.userId });
    const ids: string[] = [];
    for (let day = 1; day <= 21; day += 1) {
      const createdAt = new Date(Date.UTC(2026, 10, day));
      ids.push(await notify(viewer, "BID_OUTBID", { auctionId }, { createdAt }));
    }
    await notify(other, "BID_OUTBID", { auctionId });
    const [oldest, ...rest] = ids;
    await db
      .update(notification)
      .set({ createdAt: new Date("2026-12-01T00:00:00.000Z") })
      .where(eq(notification.id, oldest!));

    const first = await listNotifications(viewer);
    expect(first.data.map(({ notificationId }) => notificationId)).toEqual([
      oldest,
      ...rest.toReversed().slice(0, 19),
    ]);
    expect(first.data[0]).toMatchObject({ createdAt: "2026-12-01T00:00:00.000Z" });
    expect(first.meta).toMatchObject({ hasPrevious: false, hasNext: true, unreadCount: 21 });

    const second = await listNotifications(viewer, { page: 2 });
    expect(second.data.map(({ notificationId }) => notificationId)).toEqual([rest[0]]);
    expect(second.meta).toMatchObject({ page: 2, hasPrevious: true, hasNext: false });
  });

  it("既読の状態と種類で絞り込み、未読の総数は絞り込みで変えない", async () => {
    const viewer = await createSignedInUser();
    const target = { auctionId: nanoid() };
    const read = { readAt: new Date() };
    const outbid = await notify(viewer, "BID_OUTBID", target);
    const readOutbid = await notify(viewer, "BID_OUTBID", target, read);
    const closed = await notify(viewer, "AUCTION_CLOSED", target);
    const lost = await notify(viewer, "AUCTION_LOST", target, read);

    const cases: [object, string[]][] = [
      [{ readFilter: "ALL" }, [lost, closed, readOutbid, outbid]],
      [{ readFilter: "UNREAD" }, [closed, outbid]],
      [{ readFilter: "READ" }, [lost, readOutbid]],
      [{ notificationTypes: ["BID_OUTBID", "AUCTION_LOST"] }, [lost, readOutbid, outbid]],
      [{ notificationTypes: ["BID_OUTBID"], readFilter: "READ" }, [readOutbid]],
      [{ notificationTypes: ["REVIEW_RECEIVED"] }, []],
    ];
    for (const [body, expected] of cases) {
      const { data, meta } = await listNotifications(viewer, body);
      expect(data.map(({ notificationId }) => notificationId)).toEqual(expected);
      expect(meta.unreadCount).toBe(2);
    }
  });

  it("本人が受け取ったお知らせを、日英の件名と本文の部分一致で探す", async () => {
    const [viewer, other] = await Promise.all([createSignedInUser(), createSignedInUser()]);
    const maintenance = await announce(viewer, {
      ja: { title: "停止のお知らせ", body: "10%_offの期間です。" },
      en: { title: "Maintenance", body: "Service stops on Dec 1." },
    });
    const release = await announce(viewer, { en: { title: "Release", body: "Title of the body" } });
    await announce(other, { ja: { title: "停止のお知らせ", body: "Maintenance" } });
    await notify(viewer, "AUCTION_CLOSED", { auctionId: nanoid() });

    const cases: [string, string[]][] = [
      ["停止", [maintenance]],
      ["期間", [maintenance]],
      ["  mainTENANCE ", [maintenance]],
      ["stops on", [maintenance]],
      ["%_", [maintenance]],
      ["1%", []],
      ["title", [release]],
      ["ja", []],
      ["停止のお知らせ10", []],
    ];
    for (const [q, expected] of cases) {
      expect([q, await searchIds(viewer, { q })]).toEqual([q, expected]);
    }
    expect(await searchIds(viewer, { q: "e", readFilter: "READ" })).toEqual([]);
  });

  it("条件に合わない検索条件を拒否する", async () => {
    const { headers } = await createSignedInUser();
    const response = await send(
      "QUERY",
      "",
      { page: 0, readFilter: "NEW", notificationTypes: ["BID_OUTBID", "BID_OUTBID"], q: " " },
      headers,
    );
    expect(response.status).toBe(422);
    const { errors } = await response.json<{ errors: { field: string; code: string }[] }>();
    expect(errors.map(({ field, code }) => [field, code])).toEqual([
      ["readFilter", "INVALID_TYPE"],
      ["notificationTypes.1", "DUPLICATED"],
      ["q", "INVALID_LENGTH"],
      ["page", "OUT_OF_RANGE"],
    ]);
    const emptyTypes = await send("QUERY", "", { notificationTypes: [] }, headers);
    expect(emptyTypes.status).toBe(422);
  });
});

describe("getNotification", () => {
  it("お知らせの言語ごとの本文を返し、取得だけでは既読にしない", async () => {
    const viewer = await createSignedInUser();
    const content = {
      ja: { title: "停止のお知らせ", body: "1行目\n2行目" },
      en: { title: "Maintenance", body: "See https://example.com/." },
    };
    const notificationId = await announce(viewer, content);

    for (let count = 0; count < 2; count += 1) {
      expect(await getNotification(notificationId, viewer)).toEqual({
        notificationId,
        notificationType: "ANNOUNCEMENT",
        title: { ja: "停止のお知らせ", en: "Maintenance" },
        target: null,
        detail: null,
        content,
        readAt: null,
        createdAt: expect.any(String),
      });
    }
  });

  it("現在価格と、落札・購入した数量と価格を、対象から求めて返す", async () => {
    const [closing, buyNow] = await Promise.all([
      createClosingSettlement("SETTLED"),
      createBuyNowSettlement("SETTLED"),
    ]);
    const { auctionId, settlementId } = closing;
    const { seller, winner, lateWinner, loser } = closing.users;
    await db
      .update(auction)
      .set({ currentPrice: new BigNumber("10.0005") })
      .where(eq(auction.id, auctionId));
    const auctionTitle = "手作りの棚";
    const purchase = { settlementId: buyNow.settlementId };
    const purchaseDetail = { auctionTitle, quantity: 2, unitPrice: "10" };
    const cases: [User, NotificationType, NotificationTarget, object][] = [
      [loser, "BID_OUTBID", { auctionId }, { auctionTitle, currentPrice: "10.0005" }],
      [
        lateWinner,
        "AUCTION_WON",
        { settlementId },
        { auctionTitle, quantity: 1, unitPrice: "10.0005" },
      ],
      [buyNow.users.buyer, "BUY_NOW_SETTLED", purchase, purchaseDetail],
      [buyNow.users.seller, "BUY_NOW_SETTLED", purchase, purchaseDetail],
      [seller, "AUCTION_SETTLED", { settlementId }, { auctionTitle }],
      [winner, "AUCTION_CLOSED", { auctionId }, { auctionTitle }],
    ];
    for (const [user, type, target, detail] of cases) {
      const notificationId = await notify(user, type, target);
      expect(await getNotification(notificationId, user)).toEqual({
        notificationId,
        notificationType: type,
        title: null,
        target,
        detail,
        content: null,
        readAt: null,
        createdAt: expect.any(String),
      });
    }
  });

  it("対象の名前が変わると、現在の名前を返す", async () => {
    const [viewer, seller] = await Promise.all([createSignedInUser(), createSignedInUser()]);
    const { id: auctionId } = await auctionFactory.create({ sellerUserId: seller.userId });
    const { id: removedConnectionId } = await pointsConnectionFactory.create({
      userId: viewer.userId,
      providerId: "points-removed",
    });
    const closed = await notify(viewer, "AUCTION_CLOSED", { auctionId });
    const expired = await notify(viewer, "POINTS_REAUTH_REQUIRED", {
      pointsConnectionId: removedConnectionId,
    });
    await db.update(auction).set({ title: "新しい棚" }).where(eq(auction.id, auctionId));

    expect((await getNotification(closed, viewer)).detail).toEqual({ auctionTitle: "新しい棚" });
    expect((await getNotification(expired, viewer)).detail).toEqual({
      providerDisplayName: "points-removed",
    });
  });

  it("通知を持っていても、本人が見られない対象の内容を返さない", async () => {
    const { settlementId, users } = await createClosingSettlement("SETTLED");
    const { winner, loser } = users;
    const othersTrade = await notify(loser, "AUCTION_WON", { settlementId });
    expect((await getNotification(othersTrade, loser)).detail).toEqual({
      auctionTitle: "手作りの棚",
    });
    const othersConnection = await notify(loser, "POINTS_REAUTH_REQUIRED", {
      pointsConnectionId: winner.pointsConnectionId,
    });
    expect((await getNotification(othersConnection, loser)).detail).toBeNull();
  });
});

describe("updateNotification", () => {
  it("既読にしても最初の既読日時を保ち、未読に戻すと既読日時を消す", async () => {
    const viewer = await createSignedInUser();
    const target = { auctionId: nanoid() };
    const notificationId = await notify(viewer, "AUCTION_CLOSED", target);
    await notify(viewer, "AUCTION_LOST", target);

    const startedAt = Date.now();
    const first = await updateNotification(notificationId, true, viewer);
    expect(first).toEqual({ notificationId, readAt: expect.any(String), unreadCount: 1 });
    expect(Date.parse(first.readAt!)).toBeGreaterThanOrEqual(startedAt);

    const readAt = new Date("2026-12-01T00:00:00.000Z");
    await db.update(notification).set({ readAt }).where(eq(notification.id, notificationId));
    expect(await updateNotification(notificationId, true, viewer)).toEqual({
      notificationId,
      readAt: readAt.toISOString(),
      unreadCount: 1,
    });

    const unread = { notificationId, readAt: null, unreadCount: 2 };
    expect(await updateNotification(notificationId, false, viewer)).toEqual(unread);
    expect(await updateNotification(notificationId, false, viewer)).toEqual(unread);
  });
});

describe("markAllNotificationsRead", () => {
  it("本人の未読だけを既読にし、既読の通知の既読日時を保つ", async () => {
    const [viewer, other] = await Promise.all([createSignedInUser(), createSignedInUser()]);
    const target = { auctionId: nanoid() };
    const readAt = new Date("2026-12-01T00:00:00.000Z");
    const alreadyRead = await notify(viewer, "AUCTION_CLOSED", target, { readAt });
    await notify(viewer, "AUCTION_LOST", target);
    await notify(viewer, "BID_OUTBID", target);
    await notify(other, "AUCTION_LOST", target);

    const response = await send("POST", "/read-all", {}, viewer.headers);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { unreadCount: 0 } });

    const { data, meta } = await listNotifications(viewer);
    expect(meta.unreadCount).toBe(0);
    expect(data.every((item) => item.readAt !== null)).toBe(true);
    expect(data.find(({ notificationId }) => notificationId === alreadyRead)!.readAt).toBe(
      readAt.toISOString(),
    );
    expect((await listNotifications(other)).meta.unreadCount).toBe(1);
  });
});

describe("deleteNotification", () => {
  it("本人の通知だけを削除し、お知らせの本文とほかの受信者の通知を残す", async () => {
    const [viewer, other] = await Promise.all([createSignedInUser(), createSignedInUser()]);
    const { id: announcementId } = await announcementFactory.create({
      senderUserId: other.userId,
    });
    const [own, others] = await Promise.all(
      [viewer, other].map((user) =>
        notify(user, "ANNOUNCEMENT", {}, { announcementId, target: null }),
      ),
    );

    const response = await send("DELETE", `/${own}`, undefined, viewer.headers);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(await searchIds(viewer, {})).toEqual([]);
    expect(await searchIds(other, {})).toEqual([others]);
    expect(
      await db.select().from(announcement).where(eq(announcement.id, announcementId)),
    ).toHaveLength(1);

    const again = await send("DELETE", `/${own}`, undefined, viewer.headers);
    expect(again.status).toBe(404);
    expect(await again.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
  });
});

// --------------------------------------------------

it.each([
  ["getNotification", "QUERY", {}],
  ["updateNotification", "PATCH", { read: true }],
  ["deleteNotification", "DELETE", undefined],
])("%sは、他人の通知と存在しない通知に同じ404を返し、何も変えない", async (_, method, body) => {
  const [viewer, recipient] = await Promise.all([createSignedInUser(), createSignedInUser()]);
  const notificationId = await notify(recipient, "AUCTION_CLOSED", { auctionId: nanoid() });
  for (const id of [notificationId, nanoid()]) {
    const response = await send(method, `/${id}`, body, viewer.headers);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
  }
  expect((await listNotifications(recipient)).data).toMatchObject([
    { notificationId, readAt: null },
  ]);
});

it.each([
  ["listNotifications", "QUERY", "", {}],
  ["getNotification", "QUERY", "/id", {}],
  ["updateNotification", "PATCH", "/id", { read: true }],
  ["markAllNotificationsRead", "POST", "/read-all", {}],
  ["deleteNotification", "DELETE", "/id", undefined],
])("%sは、ログインと利用中のアカウントを必要とする", async (_, method, path, body) => {
  const closed = await createSignedInUser({ profileStatus: "CLOSED" });
  expect((await send(method, path, body)).status).toBe(401);
  const response = await send(method, path, body, closed.headers);
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
});
