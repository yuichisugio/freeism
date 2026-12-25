import BigNumber from "bignumber.js";
import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { D1AuctionRepository } from "../../infrastructure/db/repositories/auction-repository.ts";
import { D1WatchlistRepository } from "../../infrastructure/db/repositories/watchlist-repository.ts";
import { auction } from "../../infrastructure/db/schema/auction.ts";
import { account, session, user } from "../../infrastructure/db/schema/auth.ts";
import { autoBid, bid } from "../../infrastructure/db/schema/bid.ts";
import { notification } from "../../infrastructure/db/schema/notification.ts";
import { settlement } from "../../infrastructure/db/schema/settlement.ts";
import { watchlist } from "../../infrastructure/db/schema/watchlist.ts";
import { createSignedInUser, createUser, signIn } from "../../test/support/auth.ts";
import { auctionRooms, createAuction, createBidder } from "../../test/support/bidding.ts";
import {
  auctionFactory,
  bidFactory,
  notificationFactory,
  pointsConnectionFactory,
  settlementFactory,
} from "../../test/support/factories.ts";

/**
 * 退会と再開のAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開
 */

const db = drizzle(env.DB);

afterEach(() => vi.restoreAllMocks());

function send(path: "/me/closure" | "/me/reopening", headers?: Headers) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Origin", env.APP_ORIGIN);
  requestHeaders.set("Content-Type", "application/json");
  return exports.default.fetch(
    new Request(`${env.APP_ORIGIN}/api/v1${path}`, {
      method: "POST",
      headers: requestHeaders,
      body: "{}",
    }),
  );
}

const close = (headers?: Headers) => send("/me/closure", headers);
const reopen = (headers?: Headers) => send("/me/reopening", headers);

async function findUser(userId: string) {
  return (await db.select().from(user).where(eq(user.id, userId)).get())!;
}

/** 終了したオークションへの、本人の入札を作る。 */
async function createEndedBid(pointsConnectionId: string) {
  const { id: auctionId } = await createAuction();
  await bidFactory.create({ auctionId, pointsConnectionId });
  await db.update(auction).set({ status: "CLOSING" }).where(eq(auction.id, auctionId));
  return auctionId;
}

async function createAutoBid(auctionId: string, userId: string) {
  const now = new Date();
  const autoBidMaxTickCount = new BigNumber(10);
  await db
    .insert(autoBid)
    .values({ auctionId, userId, autoBidMaxTickCount, createdAt: now, updatedAt: now });
}

/** 本人だけのデータを、利用者ごとに1件以上作る。 */
async function createPersonalData(userId: string) {
  const points = await pointsConnectionFactory.create({ userId });
  await pointsConnectionFactory.create({ userId, providerId: "points-other" });
  await pointsConnectionFactory.create({ userId, providerId: "accounts", refreshToken: null });
  await pointsConnectionFactory.create({ userId, providerId: "google", refreshToken: null });
  const auctionId = await createEndedBid(points.id);
  await createAutoBid(auctionId, userId);
  await db.insert(watchlist).values({ userId, auctionId, createdAt: new Date() });
  await notificationFactory.create({ recipientUserId: userId });
  return { auctionId };
}

/** 本人だけのデータの件数と、残っているトークンを読む。 */
async function readPersonalData(userId: string) {
  const accounts = await db.select().from(account).where(eq(account.userId, userId));
  return {
    sessions: await db.$count(session, eq(session.userId, userId)),
    providerIds: accounts.map(({ providerId }) => providerId).toSorted(),
    pointsTokens: accounts
      .filter(({ providerId }) => providerId.startsWith("points-"))
      .flatMap(({ accessToken, refreshToken }) => [accessToken, refreshToken])
      .filter((token) => token !== null).length,
    watchlist: await db.$count(watchlist, eq(watchlist.userId, userId)),
    notifications: await db.$count(notification, eq(notification.recipientUserId, userId)),
    autoBids: await db.$count(autoBid, eq(autoBid.userId, userId)),
  };
}

// --------------------------------------------------

describe("closeAccount", () => {
  it("本人だけのデータを消し、取引の記録とログインの対応を残す", async () => {
    const { userId, headers } = await createSignedInUser({
      name: "本人",
      role: "appAdmin",
      externalAccounts: '[{"service":"GitHub","accountName":"example"}]',
    });
    await signIn(userId);
    await db.update(user).set({ image: "https://example.com/a.png" }).where(eq(user.id, userId));
    const { email } = await findUser(userId);
    const { auctionId } = await createPersonalData(userId);
    const other = await createSignedInUser();
    await createPersonalData(other.userId);
    await createAutoBid(auctionId, other.userId);
    const beforeOther = await readPersonalData(other.userId);

    const response = await close(headers);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { userId, profileStatus: "CLOSED" } });
    expect(await findUser(userId)).toMatchObject({
      profileStatus: "CLOSED",
      name: "仮ユーザー",
      image: null,
      externalAccounts: "[]",
      role: "user",
      email,
    });
    expect(await readPersonalData(userId)).toEqual({
      sessions: 0,
      providerIds: ["google", "points-local", "points-other"],
      pointsTokens: 0,
      watchlist: 0,
      notifications: 0,
      autoBids: 0,
    });
    expect(await db.$count(bid, eq(bid.auctionId, auctionId))).toBe(1);
    expect(await readPersonalData(other.userId)).toEqual(beforeOther);
    expect((await close(headers)).status).toBe(401);
  });

  it("進行中の取引があれば、該当するオークションを示して拒否し、何も変えない", async () => {
    const { userId, headers } = await createSignedInUser({ name: "本人" });
    const { id: pointsConnectionId } = await pointsConnectionFactory.create({ userId });
    const { id: otherConnectionId } = await pointsConnectionFactory.create({
      userId: (await createUser()).id,
    });
    const sell = async (status: (typeof auction.$inferSelect)["status"]) =>
      (await auctionFactory.create({ sellerUserId: userId, status })).id;
    const settle = (auctionId: string, overrides: Partial<typeof settlement.$inferInsert> = {}) =>
      settlementFactory.create({ auctionId, ...overrides });

    const [scheduled, open, soldPending] = [
      await sell("SCHEDULED"),
      await sell("OPEN"),
      await sell("CLOSING"),
    ];
    await settle(soldPending);
    const { id: bidding } = await createAuction();
    await bidFactory.create({ auctionId: bidding, pointsConnectionId });
    const biddenPending = await createEndedBid(pointsConnectionId);
    await settle(biddenPending);
    const { id: buying } = await createAuction();
    await settle(buying, { pointsConnectionId, quantity: 1 });
    // 本人が購入したオークションで、ほかの人の精算が確定していない。
    const { id: boughtPending } = await createAuction();
    await settle(boughtPending, { pointsConnectionId, quantity: 1, status: "SETTLED" });
    await settle(boughtPending, { pointsConnectionId: otherConnectionId, quantity: 1 });

    // 妨げない取引。
    await sell("CANCELLED");
    await settle(await sell("CLOSING"), { status: "SETTLED" });
    await settle(await sell("CLOSING"), { status: "SETTLEMENT_FAILED" });
    await settle(await createEndedBid(pointsConnectionId), { status: "SETTLED" });
    const { id: bought } = await createAuction();
    await settle(bought, { pointsConnectionId, quantity: 1, status: "SETTLED" });
    await settle(await createEndedBid(otherConnectionId));
    // 購入が成立しなかったオークションの、ほかの人の精算。
    const { id: restored } = await createAuction();
    await settle(restored, { pointsConnectionId, quantity: 1, status: "FAILED_RESTORED" });
    await settle(restored, { pointsConnectionId: otherConnectionId, quantity: 1 });
    await createPersonalData(userId);

    const before = await readPersonalData(userId);
    const response = await close(headers);

    expect(response.status).toBe(409);
    const problem = await response.json<{ code: string; auctionIds: string[] }>();
    expect(problem.code).toBe("ACCOUNT_CLOSE_BLOCKED");
    expect(problem.auctionIds.toSorted()).toEqual(
      [scheduled, open, soldPending, bidding, biddenPending, buying, boughtPending].toSorted(),
    );
    expect(await findUser(userId)).toMatchObject({ profileStatus: "ACTIVE", name: "本人" });
    expect(await readPersonalData(userId)).toEqual(before);
  });

  it("未ログインには401、退会済みの本人には403 ACCOUNT_CLOSEDを返す", async () => {
    const { headers } = await createSignedInUser({ profileStatus: "CLOSED" });
    expect((await close()).status).toBe(401);
    const response = await close(headers);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
  });
});

describe("本人の確認の後に、退会が先に確定した操作", () => {
  /** 本人の確認を終えた操作が、確定する前に退会した利用者を作る。 */
  async function createClosedBidder() {
    const bidder = await createBidder("本人");
    expect((await close(await signIn(bidder.userId))).status).toBe(200);
    return bidder;
  }

  it("入札と即時購入を受理しない", async () => {
    const bidder = await createClosedBidder();
    const { id } = await createAuction({ buyNowPriceTickCount: new BigNumber(5) });

    await expect(bidder.placeBid(id, { priceTickCount: "1" })).rejects.toMatchObject({
      code: "POINTS_LINK_REQUIRED",
    });
    await expect(bidder.buyNow(id)).rejects.toMatchObject({ code: "POINTS_LINK_REQUIRED" });

    expect(await db.$count(bid, eq(bid.auctionId, id))).toBe(0);
    expect(await db.$count(settlement, eq(settlement.auctionId, id))).toBe(0);
  });

  it("出品を保存しない", async () => {
    const { userId } = await createClosedBidder();
    const newAuction = auctionFactory.build({ sellerUserId: userId });

    await expect(
      new D1AuctionRepository(db).createAll(
        [
          {
            id: newAuction.id,
            sellerUserId: userId,
            providerId: newAuction.providerId,
            packageNames: [],
            pointPackageComponents: newAuction.pointPackageComponents,
            title: newAuction.title,
            description: null,
            externalUrls: [],
            quantity: 1,
            startsAt: newAuction.startsAt,
            endsAt: newAuction.endsAt,
            buyNowPriceTickCount: null,
            extensionThresholdSeconds: null,
            extensionDurationSeconds: null,
            maxExtensions: null,
          },
        ],
        {
          actorUserId: userId,
          operation: "AUCTION_CREATE",
          idempotencyKey: nanoid(),
          payloadHash: "hash",
          responseStatus: 201,
          data: [],
          createdAt: new Date(),
        },
      ),
    ).rejects.toThrow();

    expect(await db.$count(auction, eq(auction.sellerUserId, userId))).toBe(0);
  });

  it("ウォッチリストへ追加しない", async () => {
    const { userId } = await createClosedBidder();
    const { id } = await createAuction();

    await new D1WatchlistRepository(db).add(userId, id);

    expect(await readPersonalData(userId)).toMatchObject({ watchlist: 0 });
  });

  it("連携の追加と、トークンの保存を拒否する", async () => {
    const { userId, pointsConnectionId } = await createClosedBidder();

    await expect(pointsConnectionFactory.create({ userId })).rejects.toThrow();
    await expect(
      pointsConnectionFactory.create({ userId, providerId: "accounts", refreshToken: null }),
    ).rejects.toThrow();
    await expect(
      db
        .update(account)
        .set({ accessToken: "new", refreshToken: "new" })
        .where(eq(account.id, pointsConnectionId)),
    ).rejects.toThrow();

    expect(await readPersonalData(userId)).toMatchObject({
      providerIds: ["points-local"],
      pointsTokens: 0,
    });
  });

  it("退会と入札が重なっても、どちらか一方だけを確定する", async () => {
    const [bidder, { id }] = [await createBidder(), await createAuction()];
    const headers = await signIn(bidder.userId);

    const [closure, order] = await Promise.allSettled([
      close(headers),
      auctionRooms.placeBid({
        auctionId: id,
        userId: bidder.userId,
        pointsConnectionId: bidder.pointsConnectionId,
        idempotencyKey: nanoid(),
        quantity: 1,
        priceTickCount: "1",
      }),
    ]);

    const isClosed = closure.status === "fulfilled" && closure.value.ok;
    expect(isClosed).toBe(order.status === "rejected");
    expect(await findUser(bidder.userId)).toMatchObject({
      profileStatus: isClosed ? "CLOSED" : "ACTIVE",
    });
    expect(await db.$count(bid, eq(bid.auctionId, id))).toBe(isClosed ? 0 : 1);
  });
});

describe("reopenAccount", () => {
  it("同じ本人を再開し、表示名と連携を戻さず、ログインを保つ", async () => {
    const { userId, headers } = await createSignedInUser({ name: "本人" });
    await createPersonalData(userId);
    await close(headers);
    const newHeaders = await signIn(userId);

    const response = await reopen(newHeaders);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { userId, profileStatus: "ACTIVE" } });
    expect(await findUser(userId)).toMatchObject({ profileStatus: "ACTIVE", name: "仮ユーザー" });
    expect(await readPersonalData(userId)).toMatchObject({ sessions: 1, pointsTokens: 0 });
  });

  it("すでに利用中なら、何も変えずに同じ応答を返す", async () => {
    const { userId, headers } = await createSignedInUser({ name: "本人" });
    const before = await findUser(userId);

    const response = await reopen(headers);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { userId, profileStatus: "ACTIVE" } });
    expect(await findUser(userId)).toEqual(before);
  });

  it("未ログインには401を返す", async () => {
    expect((await reopen()).status).toBe(401);
  });
});

describe("監査ログ", () => {
  it("退会と再開の成功と拒否を、本人の値を含めずに残す", async () => {
    const output = vi.spyOn(console, "info").mockImplementation(() => {});
    const { userId, headers } = await createSignedInUser();
    const { id: auctionId } = await auctionFactory.create({ sellerUserId: userId });

    const rejected = await close(headers);
    await db.update(auction).set({ status: "CANCELLED" }).where(eq(auction.id, auctionId));
    const closed = await close(headers);
    const newHeaders = await signIn(userId);
    const reopened = await reopen(newHeaders);
    // 何も変えなかった再開は、変更として残さない。
    await reopen(newHeaders);

    const requestIdOf = (response: Response) => response.headers.get("X-Request-Id");
    const common = {
      app: "markets",
      environment: "development",
      level: "info",
      event: "AUDIT",
      timestamp: expect.any(String),
      resourceType: "USER",
    };
    const entries = output.mock.calls.map(([entry]) => entry);
    expect(entries.filter(({ event }) => event === "AUDIT")).toEqual([
      {
        ...common,
        requestId: requestIdOf(rejected),
        operation: "closeAccount",
        outcome: "REJECTED",
        code: "ACCOUNT_CLOSE_BLOCKED",
      },
      {
        ...common,
        requestId: requestIdOf(closed),
        operation: "closeAccount",
        outcome: "SUCCEEDED",
        previousStatus: "ACTIVE",
        nextStatus: "CLOSED",
      },
      {
        ...common,
        requestId: requestIdOf(reopened),
        operation: "reopenAccount",
        outcome: "SUCCEEDED",
        previousStatus: "CLOSED",
        nextStatus: "ACTIVE",
      },
    ]);
  });
});
