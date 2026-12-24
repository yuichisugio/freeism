import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createUser } from "../../test/support/auth.ts";
import {
  auctionRooms,
  createAuction,
  createBidder,
  listAutoBids,
  listBids,
  listNotificationTypes,
  readAuction,
  subscribe,
} from "../../test/support/bidding.ts";
import { pointsConnectionFactory, settlementFactory } from "../../test/support/factories.ts";
import { account, user } from "../db/schema/auth.ts";
import { bid } from "../db/schema/bid.ts";
import { notification } from "../db/schema/notification.ts";

/**
 * 入札と自動入札の設定・取消が、受理の条件を確かめ、結果をまとめて保存することを確かめる。
 * 到達額の計算の組み合わせは、domainの単体テストで確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#入札api
 */

const db = drizzle(env.DB);
const MINUTE_MS = 60 * 1000;

afterEach(() => {
  vi.useRealTimers();
});

/** AuctionRoomの中も含めて、現在の日時だけを固定する。 */
function setNow(now: Date) {
  vi.useFakeTimers({ now, toFake: ["Date"] });
}

describe("placeBid", () => {
  it("手動の入札を記録し、ポイント単位の現在価格とversionを保存する", async () => {
    // 1対1の割合で最小単位が1と5の軸を満たす、最小の価格刻みは10になる。
    const component = { weight: 1, buyNowEnabled: true, publicName: null };
    const { id } = await createAuction({
      pointPackageComponents: [
        { ...component, evaluationCriterionId: "x", minimumUnit: "1" },
        { ...component, evaluationCriterionId: "y", minimumUnit: "5" },
      ],
    });
    const bidder = await createBidder();
    const now = new Date();
    setNow(now);

    expect(await bidder.placeBid(id, { priceTickCount: "3" })).toEqual({
      version: 2,
      acceptedPriceTickCount: "3",
      quantity: 1,
    });

    const saved = await readAuction(id);
    expect(saved).toMatchObject({ version: 2, status: "OPEN" });
    expect(saved.currentPrice.toFixed()).toBe("30");
    expect(await listBids(id)).toEqual([[bidder.userId, "MANUAL", 1, "3"]]);
    expect(await db.select({ bidAt: bid.bidAt }).from(bid).where(eq(bid.auctionId, id))).toEqual([
      { bidAt: now },
    ]);
  });

  it("手動の入札に続けて自動入札を1人1件ずつ記録し、versionを1だけ増やす", async () => {
    const { id } = await createAuction({ quantity: 2 });
    const [first, second, third] = [
      await createBidder(),
      await createBidder(),
      await createBidder(),
    ];
    await first.placeBid(id, { autoBidMaxTickCount: "10" });
    await second.placeBid(id, { autoBidMaxTickCount: "20" });

    // 枠は2つなので、2人とも、7に1を足した額で3人目を上回る。
    expect(await third.placeBid(id, { priceTickCount: "7" })).toMatchObject({
      version: 4,
      acceptedPriceTickCount: "7",
    });

    expect(await listBids(id)).toEqual([
      [first.userId, "AUTO", 1, "0"],
      [second.userId, "AUTO", 1, "0"],
      [third.userId, "MANUAL", 1, "7"],
      [second.userId, "AUTO", 1, "8"],
      [first.userId, "AUTO", 1, "8"],
    ]);
    expect((await readAuction(id)).currentPrice.toFixed()).toBe("8");
  });

  it("入札が増えない上限の変更では、上限だけを保存し、versionを増やさない", async () => {
    const bidder = await createBidder();
    setNow(new Date("2030-01-01T00:00:00.000Z"));
    const { id } = await createAuction({ endsAt: new Date("2030-01-02T00:00:00.000Z") });
    await bidder.placeBid(id, { autoBidMaxTickCount: "10" });
    const [before] = await listAutoBids(id);
    const auctionBefore = await readAuction(id);

    // 同じ上限の再設定では、先に設定した人の順を変えない。
    setNow(new Date("2030-01-01T00:01:00.000Z"));
    expect(await bidder.placeBid(id, { autoBidMaxTickCount: "10" })).toEqual({
      version: 2,
      acceptedPriceTickCount: "0",
      quantity: 1,
    });
    expect(await listAutoBids(id)).toEqual([before]);

    expect(await bidder.placeBid(id, { autoBidMaxTickCount: "5" })).toMatchObject({
      version: 2,
    });
    const [after] = await listAutoBids(id);
    expect(after).toMatchObject({
      createdAt: before!.createdAt,
      updatedAt: new Date("2030-01-01T00:01:00.000Z"),
    });
    expect(after!.autoBidMaxTickCount.toFixed()).toBe("5");
    expect(await listBids(id)).toHaveLength(1);
    expect(await readAuction(id)).toEqual(auctionBefore);
  });

  it("しきい値の内側の入札で終了を延ばし、上限の回数で止める", async () => {
    const endsAt = new Date(Date.now() + MINUTE_MS);
    const { id } = await createAuction({
      endsAt,
      extensionThresholdSeconds: 120,
      extensionDurationSeconds: 60,
      maxExtensions: 1,
    });
    const [first, second] = [await createBidder(), await createBidder()];

    await first.placeBid(id, { priceTickCount: "1" });
    expect(await readAuction(id)).toMatchObject({
      endsAt: new Date(endsAt.getTime() + MINUTE_MS),
      extensionCount: 1,
      version: 2,
    });

    await second.placeBid(id, { priceTickCount: "2" });
    expect(await readAuction(id)).toMatchObject({
      endsAt: new Date(endsAt.getTime() + MINUTE_MS),
      extensionCount: 1,
      version: 3,
    });
  });

  it("しきい値の内側でも、落札できる人と数量と価格が変わらない入札では延ばさない", async () => {
    const endsAt = new Date(Date.now() + MINUTE_MS);
    const { id } = await createAuction({
      quantity: 2,
      endsAt,
      extensionThresholdSeconds: 30,
      extensionDurationSeconds: 60,
      maxExtensions: 5,
    });
    const [first, second] = [await createBidder(), await createBidder()];
    await first.placeBid(id, { priceTickCount: "1" });
    await second.placeBid(id, { priceTickCount: "2" });

    setNow(new Date(endsAt.getTime() - 1000));
    // 現在価格は1人目の額で決まるため、2人目が上げても変わらない。
    await second.placeBid(id, { priceTickCount: "3" });

    expect(await readAuction(id)).toMatchObject({ endsAt, extensionCount: 0, version: 4 });
  });

  it("終了時刻の直前は受理し、終了時刻ちょうどでは終了させて拒否する", async () => {
    const endsAt = new Date("2030-01-01T00:00:00.000Z");
    const { id } = await createAuction({ endsAt });
    const [first, second] = [await createBidder(), await createBidder()];

    setNow(new Date(endsAt.getTime() - 1));
    await first.placeBid(id, { priceTickCount: "1" });
    setNow(endsAt);
    await expect(second.placeBid(id, { priceTickCount: "2" })).rejects.toMatchObject({
      code: "AUCTION_NOT_OPEN",
    });

    expect(await listBids(id)).toEqual([[first.userId, "MANUAL", 1, "1"]]);
    expect(await readAuction(id)).toMatchObject({ status: "CLOSING", version: 3 });
  });

  it("開始の処理が遅れていても、開始時刻を過ぎていれば開始してから受理する", async () => {
    const { id } = await createAuction({ status: "SCHEDULED" });
    const bidder = await createBidder();

    expect(await bidder.placeBid(id, { priceTickCount: "1" })).toMatchObject({ version: 3 });
    expect(await readAuction(id)).toMatchObject({ status: "OPEN", version: 3 });
  });

  it("出品者・状態・価格・数量・上限の誤りを、それぞれのコードで拒否する", async () => {
    const seller = await createBidder();
    const bidder = await createBidder();
    const codeOf = async (
      operator: typeof bidder,
      overrides: Parameters<typeof createAuction>[0],
      order: Parameters<typeof bidder.placeBid>[1],
    ) => {
      const { id } = await createAuction({ sellerUserId: seller.userId, ...overrides });
      return operator.placeBid(id, order).then(
        () => null,
        ({ code }: { code: string }) => code,
      );
    };
    const future = {
      startsAt: new Date(Date.now() + MINUTE_MS),
      endsAt: new Date(Date.now() + 2 * MINUTE_MS),
    };

    expect(await codeOf(seller, {}, { priceTickCount: "1" })).toBe("SELLER_CANNOT_BID");
    expect(await codeOf(bidder, { ...future, status: "SCHEDULED" }, { priceTickCount: "1" })).toBe(
      "AUCTION_NOT_OPEN",
    );
    expect(await codeOf(bidder, { status: "CANCELLED" }, { priceTickCount: "1" })).toBe(
      "AUCTION_NOT_OPEN",
    );
    expect(await codeOf(bidder, {}, { priceTickCount: "1", quantity: 2 })).toBe("INVALID_QUANTITY");
    expect(await codeOf(bidder, {}, { priceTickCount: "2", autoBidMaxTickCount: "1" })).toBe(
      "INVALID_PRICE_TICK",
    );

    const { id } = await createAuction();
    await bidder.placeBid(id, { priceTickCount: "5" });
    const rival = await createBidder();
    await expect(rival.placeBid(id, { priceTickCount: "5" })).rejects.toMatchObject({
      code: "BID_TOO_LOW",
    });
  });

  it("即時購入の結果を待つ間は、入札と自動入札の取消を拒否する", async () => {
    const { id } = await createAuction({ quantity: 2 });
    const [buyer, bidder] = [await createBidder(), await createBidder()];
    await settlementFactory.create({
      auctionId: id,
      pointsConnectionId: buyer.pointsConnectionId,
      quantity: 1,
    });

    await expect(bidder.placeBid(id, { priceTickCount: "1" })).rejects.toMatchObject({
      code: "BUY_NOW_PENDING",
    });
    await expect(
      auctionRooms.deleteAutoBid({ auctionId: id, userId: bidder.userId }),
    ).rejects.toMatchObject({ code: "BUY_NOW_PENDING" });
  });

  // --------------------------------------------------

  it("初回の入札で支払名義を固定し、2回目からは省略でき、別の名義を拒否する", async () => {
    const { id } = await createAuction();
    const bidder = await createBidder();
    const other = await pointsConnectionFactory.create({ userId: bidder.userId });

    await expect(
      bidder.placeBid(id, { pointsConnectionId: undefined, priceTickCount: "1" }),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      details: { errors: [{ field: "pointsConnectionId", code: "REQUIRED" }] },
    });
    await bidder.placeBid(id, { priceTickCount: "1" });
    await bidder.placeBid(id, { pointsConnectionId: undefined, priceTickCount: "2" });
    await expect(
      bidder.placeBid(id, { pointsConnectionId: other.id, priceTickCount: "3" }),
    ).rejects.toMatchObject({ code: "POINTS_LINK_REQUIRED" });

    expect(await listBids(id)).toEqual([
      [bidder.userId, "MANUAL", 1, "1"],
      [bidder.userId, "MANUAL", 1, "2"],
    ]);
  });

  it("他人・別の接続先・解除済み・存在しない名義を拒否する", async () => {
    const { id } = await createAuction();
    const bidder = await createBidder();
    const { userId } = bidder;
    const { id: otherUserId } = await createUser();
    const connections = await Promise.all([
      pointsConnectionFactory.create({ userId: otherUserId }),
      pointsConnectionFactory.create({ userId, providerId: "points-other" }),
      pointsConnectionFactory.create({ userId, refreshToken: null }),
    ]);

    for (const pointsConnectionId of [...connections.map(({ id }) => id), nanoid()]) {
      await expect(
        bidder.placeBid(id, { pointsConnectionId, priceTickCount: "1" }),
      ).rejects.toMatchObject({ code: "POINTS_LINK_REQUIRED" });
    }
    expect(await listBids(id)).toEqual([]);
  });

  it("ほかのオークションに設定した上限では、自動入札をしない", async () => {
    const [{ id }, other] = [await createAuction(), await createAuction()];
    const [first, second] = [await createBidder(), await createBidder()];
    await first.placeBid(other.id, { autoBidMaxTickCount: "50" });
    await first.placeBid(id, { priceTickCount: "1" });

    await second.placeBid(id, { priceTickCount: "2" });

    expect((await listBids(id)).at(-1)).toEqual([second.userId, "MANUAL", 1, "2"]);
  });

  it("名義を解除した後は、固定した名義での入札も拒否し、ほかの人の入札では自動入札が続く", async () => {
    const { id } = await createAuction();
    const [first, second] = [await createBidder(), await createBidder()];
    await first.placeBid(id, { autoBidMaxTickCount: "10" });
    await db
      .update(account)
      .set({ refreshToken: null })
      .where(eq(account.id, first.pointsConnectionId));

    await expect(first.placeBid(id, { priceTickCount: "3" })).rejects.toMatchObject({
      code: "POINTS_LINK_REQUIRED",
    });
    await second.placeBid(id, { priceTickCount: "4" });

    expect((await listBids(id)).at(-1)).toEqual([first.userId, "AUTO", 1, "5"]);
  });

  // --------------------------------------------------

  it("同じキーの再送には、終了した後も初回の結果を返し、内容が違えば拒否する", async () => {
    const { id, endsAt } = await createAuction();
    const bidder = await createBidder();
    const idempotencyKey = nanoid();
    const first = await bidder.placeBid(id, { priceTickCount: "1", idempotencyKey });

    setNow(endsAt);
    expect(await bidder.placeBid(id, { priceTickCount: "1", idempotencyKey })).toEqual(first);
    await expect(
      bidder.placeBid(id, { priceTickCount: "2", idempotencyKey }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    const other = await createAuction();
    await expect(
      bidder.placeBid(other.id, { priceTickCount: "1", idempotencyKey }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    expect(await listBids(id)).toHaveLength(1);
  });

  it("同じキーの要求が重なっても、1回だけ確定する", async () => {
    const { id } = await createAuction();
    const bidder = await createBidder();
    const order = { priceTickCount: "1", idempotencyKey: nanoid() };

    const results = await Promise.all([bidder.placeBid(id, order), bidder.placeBid(id, order)]);

    expect(results[0]).toEqual(results[1]);
    expect(await listBids(id)).toHaveLength(1);
  });

  it("同時に届いた入札を1件ずつ処理し、先の入札を反映した現在価格で判定する", async () => {
    const { id } = await createAuction();
    const bidders = await Promise.all(Array.from({ length: 5 }, () => createBidder()));

    const results = await Promise.allSettled(
      bidders.map(({ placeBid }) => placeBid(id, { priceTickCount: "1" })),
    );

    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(await listBids(id)).toHaveLength(1);
    expect(await readAuction(id)).toMatchObject({ version: 2 });
  });

  // --------------------------------------------------

  it("同じ額と数量で入札し直しても先着順を保ち、後から並んだ人が先に外れる", async () => {
    const { id } = await createAuction({ quantity: 3 });
    const [first, second, third] = [
      await createBidder(),
      await createBidder(),
      await createBidder(),
    ];
    await first.placeBid(id, { priceTickCount: "5" });
    await second.placeBid(id, { priceTickCount: "5" });
    await first.placeBid(id, { priceTickCount: "5" });

    await third.placeBid(id, { priceTickCount: "6", quantity: 2 });

    expect(await listNotificationTypes(first.userId)).toEqual([]);
    expect(await listNotificationTypes(second.userId)).toEqual(["BID_OUTBID"]);
  });

  it("暫定の落札者から外れた人に知らせ、未読の間は受信日時だけを更新する", async () => {
    const { id } = await createAuction();
    const [first, second] = [await createBidder(), await createBidder()];
    const outbid = () =>
      db.select().from(notification).where(eq(notification.recipientUserId, first.userId));
    await first.placeBid(id, { priceTickCount: "1" });
    await second.placeBid(id, { priceTickCount: "2" });
    const [unread] = await outbid();
    expect(unread).toMatchObject({
      notificationType: "BID_OUTBID",
      target: { auctionId: id },
      readAt: null,
    });

    await first.placeBid(id, { priceTickCount: "3" });
    setNow(new Date(unread!.createdAt.getTime() + MINUTE_MS));
    await second.placeBid(id, { priceTickCount: "4" });
    expect(await outbid()).toEqual([
      { ...unread, createdAt: new Date(unread!.createdAt.getTime() + MINUTE_MS) },
    ]);

    await db
      .update(notification)
      .set({ readAt: new Date() })
      .where(eq(notification.id, unread!.id));
    await first.placeBid(id, { priceTickCount: "5" });
    await second.placeBid(id, { priceTickCount: "6" });
    expect(await outbid()).toHaveLength(2);
  });

  it("自動入札の上限でも届かなくなった人には、上限に達したことも知らせる", async () => {
    const { id } = await createAuction();
    const [first, second] = [await createBidder(), await createBidder()];
    await first.placeBid(id, { autoBidMaxTickCount: "10" });

    await second.placeBid(id, { priceTickCount: "9" });
    expect(await listNotificationTypes(first.userId)).toEqual([]);
    await second.placeBid(id, { priceTickCount: "11" });

    expect(await listNotificationTypes(first.userId)).toEqual([
      "AUTO_BID_LIMIT_REACHED",
      "BID_OUTBID",
    ]);
    // 9の入札は、受理と同時に自動入札が上回り、一度も暫定の落札者になっていない。
    expect(await listNotificationTypes(second.userId)).toEqual([]);

    // 上限の通知が未読でも、外れた通知が既読なら、次に外れたときに新しく作る。
    await db
      .update(notification)
      .set({ readAt: new Date() })
      .where(eq(notification.notificationType, "BID_OUTBID"));
    await first.placeBid(id, { priceTickCount: "12" });
    await second.placeBid(id, { priceTickCount: "13" });
    expect(
      (await listNotificationTypes(first.userId)).filter((type) => type === "BID_OUTBID"),
    ).toHaveLength(2);
  });

  it("ほかのオークションの未読の通知は更新せず、退会済みの宛先には送らない", async () => {
    const [auctionA, auctionB] = [await createAuction(), await createAuction()];
    const [first, second, closed] = [
      await createBidder(),
      await createBidder(),
      await createBidder(),
    ];
    for (const { id } of [auctionA, auctionB]) {
      await first.placeBid(id, { priceTickCount: "1" });
      await second.placeBid(id, { priceTickCount: "2" });
    }
    expect(await listNotificationTypes(first.userId)).toEqual(["BID_OUTBID", "BID_OUTBID"]);

    await closed.placeBid(auctionA.id, { priceTickCount: "3" });
    await db.update(user).set({ profileStatus: "CLOSED" }).where(eq(user.id, closed.userId));
    await second.placeBid(auctionA.id, { priceTickCount: "4" });
    expect(await listNotificationTypes(closed.userId)).toEqual([]);
  });
});

// --------------------------------------------------

describe("deleteAutoBid", () => {
  it("本人の上限だけを消し、入札とversionを変えない。設定がなくても成功する", async () => {
    const { id } = await createAuction();
    const [first, second] = [await createBidder(), await createBidder()];
    await first.placeBid(id, { autoBidMaxTickCount: "10" });
    const before = await readAuction(id);

    await auctionRooms.deleteAutoBid({ auctionId: id, userId: second.userId });
    expect(await listAutoBids(id)).toHaveLength(1);
    await auctionRooms.deleteAutoBid({ auctionId: id, userId: first.userId });
    await auctionRooms.deleteAutoBid({ auctionId: id, userId: first.userId });

    expect(await listAutoBids(id)).toEqual([]);
    expect(await readAuction(id)).toEqual(before);
    await second.placeBid(id, { priceTickCount: "5" });
    expect(await listBids(id)).toHaveLength(2);
  });

  it("残る自動入札が上がれば、外れた本人へ知らせて配信し、終了は延ばさない", async () => {
    const endsAt = new Date(Date.now() + MINUTE_MS);
    const { id } = await createAuction({
      quantity: 2,
      endsAt,
      extensionThresholdSeconds: 120,
      extensionDurationSeconds: 60,
      maxExtensions: 5,
    });
    const [first, second] = [await createBidder(), await createBidder()];
    await first.placeBid(id, { autoBidMaxTickCount: "50" });
    await second.placeBid(id, { quantity: 2, autoBidMaxTickCount: "20" });
    const other = await createAuction();
    await first.placeBid(other.id, { autoBidMaxTickCount: "50" });
    const before = await readAuction(id);
    const received = await subscribe(id);

    await auctionRooms.deleteAutoBid({ auctionId: id, userId: first.userId });

    expect(await listAutoBids(id)).toMatchObject([{ userId: second.userId }]);
    expect(await listAutoBids(other.id)).toMatchObject([{ userId: first.userId }]);
    // 上限を失った1人目は0のまま動かず、2人目が1つ上の額で2つとも確保する。
    expect((await listBids(id)).at(-1)).toEqual([second.userId, "AUTO", 2, "1"]);
    const saved = await readAuction(id);
    expect(saved).toMatchObject({
      version: before.version + 1,
      endsAt: before.endsAt,
      extensionCount: before.extensionCount,
    });
    expect(saved.currentPrice.toFixed()).toBe("1");
    expect(await listNotificationTypes(first.userId)).toEqual(["BID_OUTBID"]);
    expect(await listNotificationTypes(second.userId)).toEqual([]);
    await expect
      .poll(() => received)
      .toMatchObject([{ eventType: "BID", version: saved.version, userId: second.userId }]);
  });

  it("開催中でなければ拒否する", async () => {
    const { id } = await createAuction({ status: "CLOSING" });
    const { userId } = await createBidder();
    await expect(auctionRooms.deleteAutoBid({ auctionId: id, userId })).rejects.toMatchObject({
      code: "AUCTION_NOT_OPEN",
    });
  });
});
