import BigNumber from "bignumber.js";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { HttpResponse } from "msw";
import { nanoid } from "nanoid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createAuctionRoomDependencies } from "../../app.ts";
import {
  auctionRooms,
  createAuction,
  createBidder,
  listBids,
  listNotificationTypes,
  readAuction,
  subscribe,
} from "../../test/support/bidding.ts";
import { useMockNetwork } from "../../test/support/login-providers.ts";
import {
  createPointsServer,
  type FakePointsServer,
  problem,
} from "../../test/support/oauth-server.ts";
import { linkToPoints } from "../../test/support/points-connections.ts";
import type { AuctionRoomRepository } from "../../usecases/ports/auction-room-repository.ts";
import type { Logger } from "../../usecases/ports/logger.ts";
import type { Metrics } from "../../usecases/ports/metrics.ts";
import { account } from "../db/schema/auth.ts";
import { notification } from "../db/schema/notification.ts";
import { settlement } from "../db/schema/settlement.ts";
import { AuctionRoom } from "./auction-room.ts";

/**
 * 終了から精算の確定までと、即時購入から販売の再開までを、アラームで進めて確かめる。
 * Pointsは、確定した引き落としを記録する偽のサーバーとする。
 * 1段の結果ごとの保存する内容の全分岐は、`decide-settlement.test.ts`で確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#精算
 */

const db = drizzle(env.DB);
const network = useMockNetwork();
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const DAY_MS = 24 * 60 * MINUTE_MS;

let points: FakePointsServer;

beforeEach(() => {
  points = createPointsServer();
  network.use(...points.handlers);
  // アラームは実際の時計で動くため、未来の日時に固定し、テストが呼んだときだけ動かす。
  vi.useFakeTimers({ now: new Date(Date.now() + 10 * DAY_MS), toFake: ["Date"] });
});

afterEach(() => {
  vi.useRealTimers();
});

function wait(durationMs: number) {
  vi.setSystemTime(Date.now() + durationMs);
}

function getAlarm(auctionId: string) {
  return runInDurableObject(env.AUCTION_ROOMS.getByName(auctionId), (_, { storage }) =>
    storage.getAlarm(),
  );
}

function runAlarm(auctionId: string) {
  return runDurableObjectAlarm(env.AUCTION_ROOMS.getByName(auctionId));
}

/** 精算の結果が確定するまで、設定されたアラームの時刻まで進めては動かす。 */
async function runUntilFinished(auctionId: string) {
  for (let count = 0; count < 20; count++) {
    const settlements = await listSettlements(auctionId);
    if (settlements.length > 0 && settlements.every(({ status }) => status !== "DEBITING")) return;
    const alarm = await getAlarm(auctionId);
    if (alarm !== null) vi.setSystemTime(Math.max(alarm, Date.now()));
    await runAlarm(auctionId);
  }
  throw new Error("精算が終わらない");
}

/**
 * 新しく作ったAuctionRoomを、本物のDurable Objectの中で動かす。
 * メモリから消えた後か、2つ目が動き始めた場合に当たる。
 */
function runWithNewRooms<Result>(
  auctionId: string,
  run: (createRoom: () => AuctionRoom) => Promise<Result>,
  /** 保存を差し替える。 */
  replaceCommit: (commit: Commit) => Commit = (commit) => commit,
) {
  return runInDurableObject(env.AUCTION_ROOMS.getByName(auctionId), (_, state) => {
    const dependencies = createAuctionRoomDependencies(env);
    const { rooms } = dependencies;
    const replaced: AuctionRoomRepository = {
      get: (...args) => rooms.get(...args),
      getStandings: (...args) => rooms.getStandings(...args),
      listBids: (...args) => rooms.listBids(...args),
      findPayerName: (...args) => rooms.findPayerName(...args),
      commit: replaceCommit((...args) => rooms.commit(...args)),
    };
    return run(() => new AuctionRoom(state, env, { ...dependencies, rooms: replaced }));
  });
}

type Commit = AuctionRoomRepository["commit"];
type LogEntry = Parameters<Logger["log"]>[0];
type MetricEntry = Parameters<Metrics["record"]>[0];

function listSettlements(auctionId: string) {
  return db
    .select()
    .from(settlement)
    .where(eq(settlement.auctionId, auctionId))
    .orderBy(settlement.createdAt);
}

async function readSettlement(auctionId: string) {
  return (await listSettlements(auctionId)).at(-1)!;
}

function createPayer(options: { isExpired?: boolean } = {}) {
  return createBidder(undefined, (user) => linkToPoints(points, { ...user, ...options }));
}

/** 評価軸が1つだけの、即決価格が100のオークションを作る。 */
function createSale(overrides: Parameters<typeof createAuction>[0] = {}) {
  return createAuction({
    buyNowPriceTickCount: new BigNumber(100),
    pointPackageComponents: [
      {
        evaluationCriterionId: "criterion",
        weight: 1,
        minimumUnit: "1",
        buyNowEnabled: true,
        publicName: "評価軸",
      },
    ],
    ...overrides,
  });
}

/**
 * 販売数量2へ、a・b・cの順に高い額で入札し、終了時刻まで進める。
 * aとbが、ギリギリ落選者のcの額で落札する。
 */
async function createClosedSale() {
  // 終了時にも、入札者のAccess Tokenの期限が切れていないようにする。
  const endsAt = new Date(Date.now() + 5 * MINUTE_MS);
  const auction = await createSale({ quantity: 2, endsAt });
  const [a, b, c] = [await createPayer(), await createPayer(), await createPayer()];
  await a.placeBid(auction.id, { priceTickCount: "3" });
  await c.placeBid(auction.id, { priceTickCount: "3" });
  await a.placeBid(auction.id, { priceTickCount: "9" });
  await b.placeBid(auction.id, { priceTickCount: "8" });
  vi.setSystemTime(auction.endsAt);
  return { ...auction, a, b, c };
}

/** 確定した引き落としを、Points本人の`sub`と必要額で返す。 */
function listDebits() {
  return points.debits.map(({ winners }) =>
    winners.map(({ sub, components }) => [sub, components[0]!.requiredAmount]),
  );
}

const loseResponse: FakePointsServer["interceptDebit"] = async (process) => {
  await process();
  return HttpResponse.error();
};

/** 一括精算の1回目だけ、応答を差し替える。 */
function interceptFirstDebit(intercept: FakePointsServer["interceptDebit"]) {
  points.interceptDebit = (process) => {
    points.interceptDebit = (next) => next();
    return intercept(process);
  };
}

// --------------------------------------------------

describe("終了時の精算", () => {
  it("終了と同じアラームで全員分を1回で引き落とし、全員へ結果を知らせる", async () => {
    const { id, sellerUserId, a, b, c } = await createClosedSale();

    await runAlarm(id);

    // aは3へcより先に到達したため3、後から到達したbは1単位を足した4を支払う。
    expect(listDebits()).toEqual([
      [
        [a.pointsSubject, "3"],
        [b.pointsSubject, "4"],
      ],
    ]);
    const settled = await readSettlement(id);
    expect(settled).toMatchObject({
      pointsConnectionId: null,
      quantity: null,
      status: "SETTLED",
      rejectedUsers: [],
      nextAttemptAt: null,
      debitedAt: new Date(points.debits[0]!.debitedAt),
      idempotencyKey: points.debits[0]!.idempotencyKey,
    });
    expect(await getAlarm(id)).toBeNull();
    expect(await listNotificationTypes(sellerUserId)).toEqual([
      "AUCTION_CLOSED",
      "AUCTION_SETTLED",
    ]);
    for (const { userId } of [a, b]) {
      expect(await listNotificationTypes(userId)).toEqual(["AUCTION_CLOSED", "AUCTION_WON"]);
    }
    expect(await listNotificationTypes(c.userId)).toEqual([
      "AUCTION_CLOSED",
      "AUCTION_LOST",
      "BID_OUTBID",
    ]);
    expect(
      await db
        .select({ type: notification.notificationType, target: notification.target })
        .from(notification)
        .where(eq(notification.recipientUserId, a.userId)),
    ).toEqual(
      expect.arrayContaining([
        { type: "AUCTION_CLOSED", target: { auctionId: id } },
        { type: "AUCTION_WON", target: { settlementId: settled.id } },
      ]),
    );
  });

  it("入札がなければ、Pointsへ送らずに確定する", async () => {
    const { id, sellerUserId, endsAt } = await createSale();
    vi.setSystemTime(endsAt);

    await auctionRooms.wake(id);

    expect(await readSettlement(id)).toMatchObject({ status: "SETTLED", debitedAt: null });
    expect(await getAlarm(id)).toBeNull();
    expect(points.debits).toEqual([]);
    expect(await listNotificationTypes(sellerUserId)).toEqual([
      "AUCTION_CLOSED",
      "AUCTION_SETTLED",
    ]);
  });

  it("残高不足の人を除いて次点を繰り上げ、新しい要求で1回だけ引き落とす", async () => {
    const { id, a, b, c } = await createClosedSale();
    points.rejectedSubjects.set(a.pointsSubject, "INSUFFICIENT_BALANCE");

    await runAlarm(id);
    const replaced = await readSettlement(id);
    expect(replaced).toMatchObject({ status: "DEBITING", sentAt: null });
    expect(await getAlarm(id)).toBe(Date.now());

    await runAlarm(id);
    expect(listDebits()).toEqual([
      [
        [b.pointsSubject, "0"],
        [c.pointsSubject, "0"],
      ],
    ]);
    expect(await readSettlement(id)).toMatchObject({
      status: "SETTLED",
      idempotencyKey: replaced.idempotencyKey,
      rejectedUsers: [{ userId: a.userId, reason: "INSUFFICIENT_BALANCE" }],
    });
    expect(await listNotificationTypes(a.userId)).toEqual(["AUCTION_CLOSED", "AUCTION_LOST"]);
    expect(await listNotificationTypes(c.userId)).toContain("AUCTION_WON");
  });

  it("送る前に解除・失効が分かった人を除き、全員が除かれたら送らずに確定する", async () => {
    const { id, a, b, c } = await createClosedSale();
    for (const { pointsConnectionId } of [a, b, c]) {
      await db
        .update(account)
        .set({ accessToken: null, refreshToken: null })
        .where(eq(account.id, pointsConnectionId));
    }

    await runUntilFinished(id);

    expect(points.debits).toEqual([]);
    const settled = await readSettlement(id);
    expect(settled).toMatchObject({ status: "SETTLED", sentAt: null, debitedAt: null });
    expect(settled.rejectedUsers).toEqual(
      [a, b, c].map(({ userId }) => ({ userId, reason: "AUTHORIZATION_UNAVAILABLE" })),
    );
    for (const { userId } of [a, b, c]) {
      const notificationTypes = await listNotificationTypes(userId);
      expect(notificationTypes).toContain("AUCTION_LOST");
      expect(notificationTypes).not.toContain("AUCTION_WON");
    }
  });

  it("トークンだけが拒否された人は、更新して同じ要求で送り直し、除かない", async () => {
    const { id } = await createClosedSale();
    for (const { accessToken } of points.issued) points.rejectedAccessTokens.add(accessToken);

    await runAlarm(id);
    const waiting = await readSettlement(id);
    expect(waiting).toMatchObject({ status: "DEBITING", sentAt: null, rejectedUsers: [] });

    await runUntilFinished(id);
    expect(await readSettlement(id)).toMatchObject({ status: "SETTLED", rejectedUsers: [] });
    expect(points.debits.map(({ idempotencyKey }) => idempotencyKey)).toEqual([
      waiting.idempotencyKey,
    ]);
  });

  it("更新した後のトークンも拒否された人は、確定失効として除く", async () => {
    const { id, a, b, c } = await createClosedSale();
    points.rejectedSubjects.set(b.pointsSubject, "AUTHORIZATION_UNAVAILABLE");
    // 精算の作成と同じ時刻に更新しないように、段の間で時刻を進める。
    for (let count = 0; count < 5; count++) {
      await runAlarm(id);
      wait(SECOND_MS);
    }

    expect(listDebits()).toEqual([
      [
        [a.pointsSubject, "0"],
        [c.pointsSubject, "0"],
      ],
    ]);
    expect(await readSettlement(id)).toMatchObject({
      status: "SETTLED",
      rejectedUsers: [{ userId: b.userId, reason: "AUTHORIZATION_UNAVAILABLE" }],
    });
    expect(await listNotificationTypes(b.userId)).toContain("POINTS_REAUTH_REQUIRED");
  });

  it("1回で更新しきれない人数でも、全員の更新を終えてから1回で引き落とす", async () => {
    const winnerCount = 20;
    const { id, endsAt } = await createSale({ quantity: winnerCount });
    for (let count = 0; count < winnerCount; count++) {
      const payer = await createPayer({ isExpired: true });
      await payer.placeBid(id, { priceTickCount: "0" });
    }
    vi.setSystemTime(endsAt);

    await runAlarm(id);
    expect(points.debits).toEqual([]);
    expect(await getAlarm(id)).toBe(Date.now());

    await runUntilFinished(id);
    expect(listDebits().map((winners) => winners.length)).toEqual([winnerCount]);
  });

  it("評価軸の停止では、候補を除かずに失敗とし、全員へ知らせる", async () => {
    const { id, sellerUserId, a, c } = await createClosedSale();
    points.unavailableCriteria.set("criterion", "INACTIVE");

    await runAlarm(id);

    const failed = await readSettlement(id);
    expect(failed).toMatchObject({ status: "SETTLEMENT_FAILED", rejectedUsers: [] });
    expect(await getAlarm(id)).toBeNull();
    const failureTargets = async (recipientUserId: string) =>
      (
        await db
          .select()
          .from(notification)
          .where(eq(notification.recipientUserId, recipientUserId))
      )
        .filter(({ notificationType }) => notificationType === "SETTLEMENT_FAILED")
        .map(({ target }) => target);
    expect(await failureTargets(sellerUserId)).toEqual([{ settlementId: failed.id }]);
    expect(await failureTargets(a.userId)).toEqual([{ settlementId: failed.id }]);
    expect(await failureTargets(c.userId)).toEqual([{ auctionId: id }]);
  });

  it("回数の制限では、示された時刻のアラームで送り直す", async () => {
    const { id } = await createClosedSale();
    interceptFirstDebit(() => problem(429, "RATE_LIMITED", { "Retry-After": "90" }));

    await runAlarm(id);
    const retryAt = Date.now() + 90 * SECOND_MS;
    expect(await readSettlement(id)).toMatchObject({ status: "DEBITING", sentAt: null });
    expect(await getAlarm(id)).toBe(retryAt);

    vi.setSystemTime(retryAt);
    await runAlarm(id);
    expect(await readSettlement(id)).toMatchObject({ status: "SETTLED" });
  });
});

// --------------------------------------------------

describe("即時購入", () => {
  it("確保と結果を配信し、待つ間の操作を拒否して、結果の後に再開する", async () => {
    const { id, sellerUserId } = await createSale({ quantity: 3 });
    const [buyer, a, b, c] = [
      await createPayer(),
      await createPayer(),
      await createPayer(),
      await createPayer(),
    ];
    await a.placeBid(id, { priceTickCount: "0" });
    await b.placeBid(id, { autoBidMaxTickCount: "10" });
    await c.placeBid(id, { priceTickCount: "0" });
    const received = await subscribe(id);

    const { settlementId } = await buyer.buyNow(id, { quantity: 2 });
    expect(await getAlarm(id)).toBe(Date.now());
    for (const operation of [
      () => c.placeBid(id, { priceTickCount: "5" }),
      () => c.placeBid(id, { autoBidMaxTickCount: "5" }),
      () => auctionRooms.deleteAutoBid({ auctionId: id, userId: b.userId }),
      () => c.buyNow(id),
      () => auctionRooms.cancelOpenAuction(id),
    ]) {
      await expect(operation()).rejects.toMatchObject({ code: "BUY_NOW_PENDING" });
    }

    await runAlarm(id);

    expect(listDebits()).toEqual([[[buyer.pointsSubject, "200"]]]);
    expect(await readSettlement(id)).toMatchObject({ id: settlementId, status: "SETTLED" });
    // 残る1個を先着のaが取っていたため、bの自動入札が1へ上がる。
    expect((await listBids(id)).at(-1)).toEqual([b.userId, "AUTO", 1, "1"]);
    expect(await readAuction(id)).toMatchObject({ status: "OPEN", version: 6 });
    expect((await readAuction(id)).currentPrice.toFixed()).toBe("1");
    await expect
      .poll(() => received)
      .toMatchObject([
        { version: 5, eventType: "QUANTITY_CHANGED", remainingQuantity: 1, buyNowPending: true },
        { version: 6, eventType: "QUANTITY_CHANGED", remainingQuantity: 1, buyNowPending: false },
        { version: 6, eventType: "BID", userId: b.userId },
      ]);
    expect(await listNotificationTypes(buyer.userId)).toEqual(["BUY_NOW_SETTLED"]);
    expect(await listNotificationTypes(sellerUserId)).toEqual(["BUY_NOW_SETTLED"]);
    // 確保の前は3人とも落札者だったため、外れた2人へ知らせる。
    expect(await listNotificationTypes(a.userId)).toEqual(["BID_OUTBID"]);
    expect(await listNotificationTypes(b.userId)).toEqual([]);
    expect(await listNotificationTypes(c.userId)).toEqual(["BID_OUTBID"]);

    // 即時購入で固定した名義は、入札で省ける。
    await buyer.placeBid(id, { pointsConnectionId: undefined, priceTickCount: "20" });
    const other = await linkToPoints(points, { userId: buyer.userId });
    await expect(
      buyer.placeBid(id, { pointsConnectionId: other.id, priceTickCount: "30" }),
    ).rejects.toMatchObject({ code: "POINTS_LINK_REQUIRED" });
  });

  it("売り切れたら、自動入札を上げずに終了し、終了時の精算を送らずに確定する", async () => {
    const { id } = await createSale({ quantity: 2 });
    const [buyer, a, b] = [await createPayer(), await createPayer(), await createPayer()];
    await a.placeBid(id, { autoBidMaxTickCount: "10" });
    await b.placeBid(id, { autoBidMaxTickCount: "10" });
    const bids = await listBids(id);

    await buyer.buyNow(id, { quantity: 2 });
    await runAlarm(id);

    expect(await listBids(id)).toEqual(bids);
    expect(await readAuction(id)).toMatchObject({ status: "CLOSING" });
    expect((await readAuction(id)).currentPrice.toFixed()).toBe("100");
    expect(await listSettlements(id)).toMatchObject([
      { quantity: 2, status: "SETTLED" },
      { quantity: null, status: "SETTLED", debitedAt: null },
    ]);
    expect(points.debits).toHaveLength(1);
    expect(await listNotificationTypes(a.userId)).toEqual([
      "AUCTION_CLOSED",
      "AUCTION_LOST",
      "AUTO_BID_LIMIT_REACHED",
      "BID_OUTBID",
    ]);
  });

  it("不成立なら確保を戻し、確保の前と同じ配分なら誰にも外れたことを知らせない", async () => {
    const { id, sellerUserId } = await createSale({ quantity: 1 });
    const [buyer, a] = [await createPayer(), await createPayer()];
    await a.placeBid(id, { priceTickCount: "3" });
    points.rejectedSubjects.set(buyer.pointsSubject, "INSUFFICIENT_BALANCE");
    const received = await subscribe(id);

    await buyer.buyNow(id);
    expect((await readAuction(id)).currentPrice.toFixed()).toBe("100");
    await runAlarm(id);

    expect(await readSettlement(id)).toMatchObject({
      status: "FAILED_RESTORED",
      rejectedUsers: [{ userId: buyer.userId, reason: "INSUFFICIENT_BALANCE" }],
    });
    expect(await readAuction(id)).toMatchObject({ status: "OPEN", version: 4 });
    expect((await readAuction(id)).currentPrice.toFixed()).toBe("3");
    await expect
      .poll(() => received)
      .toMatchObject([
        { version: 3, remainingQuantity: 0, buyNowPending: true },
        { version: 4, remainingQuantity: 1, buyNowPending: false },
      ]);
    expect(await listNotificationTypes(buyer.userId)).toEqual(["BUY_NOW_FAILED"]);
    expect(await listNotificationTypes(sellerUserId)).toEqual([]);
    expect(await listNotificationTypes(a.userId)).toEqual([]);

    points.rejectedSubjects.clear();
    await buyer.buyNow(id);
    await runAlarm(id);
    expect(await readAuction(id)).toMatchObject({ status: "CLOSING" });
  });

  it("手順の失敗では、確保を戻さずに残りの数量で再開する", async () => {
    const { id, sellerUserId } = await createSale({ quantity: 3 });
    const [buyer, a, b] = [await createPayer(), await createPayer(), await createPayer()];
    await a.placeBid(id, { priceTickCount: "2" });
    await b.placeBid(id, { priceTickCount: "1" });
    await buyer.buyNow(id, { quantity: 2 });
    interceptFirstDebit(() => problem(403, "ACCESS_TOKEN_CLIENT_MISMATCH"));
    const received = await subscribe(id);

    await runAlarm(id);

    expect(await readSettlement(id)).toMatchObject({ status: "SETTLEMENT_FAILED" });
    // 残る1個をaが取り、bは外れる。
    expect((await readAuction(id)).currentPrice.toFixed()).toBe("2");
    await expect
      .poll(() => received)
      .toMatchObject([
        { eventType: "QUANTITY_CHANGED", remainingQuantity: 1, buyNowPending: false },
      ]);
    expect(await listNotificationTypes(buyer.userId)).toEqual(["SETTLEMENT_FAILED"]);
    expect(await listNotificationTypes(sellerUserId)).toEqual(["SETTLEMENT_FAILED"]);
    expect(await listNotificationTypes(a.userId)).toEqual([]);
    expect(await listNotificationTypes(b.userId)).toEqual(["BID_OUTBID"]);
    await expect(buyer.buyNow(id, { quantity: 2 })).rejects.toMatchObject({
      code: "BUY_NOW_QUANTITY_UNAVAILABLE",
    });
    await buyer.buyNow(id, { quantity: 1 });
  });

  it("結果が終了時刻の後に分かれば、自動入札を1回計算してから終了し、残りを精算する", async () => {
    const { id, endsAt } = await createSale({ quantity: 2 });
    const [buyer, a, b] = [await createPayer(), await createPayer(), await createPayer()];
    await a.placeBid(id, { priceTickCount: "0" });
    await b.placeBid(id, { autoBidMaxTickCount: "10" });
    await buyer.buyNow(id);
    interceptFirstDebit(loseResponse);
    vi.setSystemTime(endsAt.getTime() - SECOND_MS);
    await runAlarm(id);

    // 結果を待つ間は、終了時刻のアラームが来ても終了しない。
    expect(await getAlarm(id)).toBe(endsAt.getTime());
    vi.setSystemTime(endsAt);
    await runAlarm(id);
    expect(await readAuction(id)).toMatchObject({ status: "OPEN" });
    expect(await getAlarm(id)).toBe(endsAt.getTime() - SECOND_MS + MINUTE_MS);

    await runUntilFinished(id);
    expect((await listBids(id)).at(-1)).toEqual([b.userId, "AUTO", 1, "1"]);
    expect(await readAuction(id)).toMatchObject({ status: "CLOSING", endsAt });
    expect(listDebits()).toEqual([[[buyer.pointsSubject, "100"]], [[b.pointsSubject, "1"]]]);
  });

  it("送れないまま1日が過ぎたら確保を戻し、遅れて引き落とさない", async () => {
    const { id } = await createSale({
      quantity: 1,
      endsAt: new Date(Date.now() + 3 * DAY_MS),
    });
    const buyer = await createPayer();
    await buyer.buyNow(id);
    await db
      .update(account)
      .set({ accessTokenExpiresAt: null })
      .where(eq(account.id, buyer.pointsConnectionId));
    points.interceptTokenRequest = () => problem(503, "SERVICE_UNAVAILABLE");
    await runAlarm(id);
    expect(await getAlarm(id)).toBe(Date.now() + MINUTE_MS);

    wait(DAY_MS);
    points.interceptTokenRequest = () => undefined;
    await runAlarm(id);

    expect(await readSettlement(id)).toMatchObject({ status: "FAILED_RESTORED", sentAt: null });
    expect(points.debits).toEqual([]);
    expect(await getAlarm(id)).toBe((await readAuction(id)).endsAt.getTime());
  });
});

// --------------------------------------------------

describe("結果不明と失敗からの復旧", () => {
  it("応答を失い、メモリからも消えたら、同じキーで確かめ、二重に引き落とさない", async () => {
    const { id } = await createClosedSale();
    interceptFirstDebit(loseResponse);
    await runAlarm(id);
    const unknown = await readSettlement(id);
    expect(unknown).toMatchObject({ status: "DEBITING", sentAt: new Date() });
    expect(await getAlarm(id)).toBe(Date.now() + MINUTE_MS);

    wait(MINUTE_MS);
    await runWithNewRooms(id, (createRoom) => createRoom().alarm());

    expect(await readSettlement(id)).toMatchObject({
      status: "SETTLED",
      idempotencyKey: unknown.idempotencyKey,
      sentAt: unknown.sentAt,
      debitedAt: new Date(points.debits[0]!.debitedAt),
    });
    expect(points.debits).toHaveLength(1);
  });

  it("引き落とし済みで応答を失った後に認可が拒否されても、候補と確保を変えない", async () => {
    const { id } = await createSale({ quantity: 2 });
    const buyer = await createPayer();
    await buyer.buyNow(id);
    interceptFirstDebit(loseResponse);
    await runAlarm(id);
    for (const { accessToken } of points.issued) points.rejectedAccessTokens.add(accessToken);

    wait(MINUTE_MS);
    await runAlarm(id);
    expect(await readSettlement(id)).toMatchObject({ status: "DEBITING", rejectedUsers: [] });
    await expect(buyer.buyNow(id)).rejects.toMatchObject({ code: "BUY_NOW_PENDING" });

    // 更新したトークンで確かめると、初回の結果が分かる。
    await runUntilFinished(id);
    expect(await readSettlement(id)).toMatchObject({ status: "SETTLED" });
    expect(points.debits).toHaveLength(1);
  });

  it("結果不明のまま期限が来たら、期限の直前から送らずに失敗とし、確保を戻さない", async () => {
    const { id } = await createSale({ endsAt: new Date(Date.now() + 3 * DAY_MS) });
    const buyer = await createPayer();
    await buyer.buyNow(id);
    let attempts = 0;
    points.interceptDebit = () => {
      attempts += 1;
      return HttpResponse.error();
    };
    await runAlarm(id);
    const deadline = Date.now() + DAY_MS;
    wait(DAY_MS - MINUTE_MS);
    await runAlarm(id);

    expect(attempts).toBe(1);
    expect(await getAlarm(id)).toBe(deadline);
    vi.setSystemTime(deadline);
    await runAlarm(id);
    expect(attempts).toBe(1);
    expect((await listSettlements(id))[0]).toMatchObject({ status: "SETTLEMENT_FAILED" });
    expect(await readAuction(id)).toMatchObject({ status: "CLOSING" });
  });

  it("Pointsの応答を待つ間も、入札などの操作に答える", async () => {
    const { id } = await createSale({ quantity: 2 });
    const [buyer, other] = [await createPayer(), await createPayer()];
    await buyer.buyNow(id);
    const codes: unknown[] = [];
    interceptFirstDebit(async (process) => {
      await other
        .placeBid(id, { priceTickCount: "1" })
        .catch(({ code }: { code: string }) => codes.push(code));
      return process();
    });

    await runAlarm(id);

    expect(codes).toEqual(["BUY_NOW_PENDING"]);
    expect(await readSettlement(id)).toMatchObject({ status: "SETTLED" });
  });

  /** 指定した回の保存だけを、保存する前か後に失敗させて、アラームを1回動かす。 */
  function runAlarmFailingAt(auctionId: string, position: number, isSaved: boolean) {
    let count = 0;
    return runWithNewRooms(
      auctionId,
      (createRoom) =>
        createRoom()
          .alarm()
          .catch(() => undefined),
      (commit) =>
        async (...args) => {
          count += 1;
          if (count !== position) return commit(...args);
          if (isSaved) await commit(...args);
          throw new Error("D1_ERROR: Network connection lost.");
        },
    );
  }

  /** 1回のアラームでの保存の位置と、失敗が保存の前か後か。 */
  const failures = [1, 2, 3, 4].flatMap((position) =>
    [false, true].map((isSaved) => ({ position, isSaved })),
  );

  it.each(failures)(
    "終了時の精算の保存が失敗しても（何回目：$position、保存済み：$isSaved）、1回だけ引き落とす",
    async ({ position, isSaved }) => {
      const { id, a, b, c } = await createClosedSale();
      points.rejectedSubjects.set(b.pointsSubject, "INSUFFICIENT_BALANCE");

      // 除外の後の新しい要求でも、同じ位置で失敗させる。
      await runAlarmFailingAt(id, position, isSaved);
      wait(MINUTE_MS);
      await runAlarmFailingAt(id, position, isSaved);
      wait(MINUTE_MS);
      await auctionRooms.wake(id);
      await runUntilFinished(id);

      expect(listDebits()).toEqual([
        [
          [a.pointsSubject, "0"],
          [c.pointsSubject, "0"],
        ],
      ]);
      const settlements = await listSettlements(id);
      expect(settlements).toHaveLength(1);
      expect(settlements[0]).toMatchObject({
        status: "SETTLED",
        rejectedUsers: [{ userId: b.userId, reason: "INSUFFICIENT_BALANCE" }],
        debitedAt: new Date(points.debits[0]!.debitedAt),
      });
      const types = await listNotificationTypes(a.userId);
      expect(types.filter((type) => type === "AUCTION_WON")).toHaveLength(1);
    },
  );

  it.each(failures)(
    "即時購入の保存が失敗しても（何回目：$position、保存済み：$isSaved）、引き落としと確保が一致する",
    async ({ position, isSaved }) => {
      const { id } = await createSale({ quantity: 2 });
      const [buyer, a, b] = [await createPayer(), await createPayer(), await createPayer()];
      await a.placeBid(id, { priceTickCount: "0" });
      await b.placeBid(id, { autoBidMaxTickCount: "10" });
      await buyer.buyNow(id);

      await runAlarmFailingAt(id, position, isSaved);
      wait(MINUTE_MS);
      await auctionRooms.wake(id);
      await runUntilFinished(id);

      expect(listDebits()).toEqual([[[buyer.pointsSubject, "100"]]]);
      expect(await listSettlements(id)).toMatchObject([{ status: "SETTLED", quantity: 1 }]);
      expect(await readAuction(id)).toMatchObject({ status: "OPEN", version: 5 });
      expect((await listBids(id)).slice(2)).toEqual([[b.userId, "AUTO", 1, "1"]]);
      await expect(b.buyNow(id, { quantity: 2 })).rejects.toMatchObject({
        code: "BUY_NOW_QUANTITY_UNAVAILABLE",
      });
    },
  );

  it("送る直前に別のAuctionRoomが精算を終えていれば、古い要求を送らない", async () => {
    const { id, a, b, c } = await createClosedSale();
    points.rejectedSubjects.set(b.pointsSubject, "INSUFFICIENT_BALANCE");
    await auctionRooms.wake(id);
    let isInterrupted = false;

    await runWithNewRooms(
      id,
      (createRoom) => createRoom().alarm(),
      (commit) =>
        async (...args) => {
          if (!isInterrupted) {
            isInterrupted = true;
            await runWithNewRooms(id, async (createRoom) => {
              await createRoom().alarm();
              await createRoom().alarm();
            });
            // 古い要求が届けば、2回目の引き落としが成功する状態にする。
            points.rejectedSubjects.clear();
          }
          return commit(...args);
        },
    );

    expect(listDebits()).toEqual([
      [
        [a.pointsSubject, "0"],
        [c.pointsSubject, "0"],
      ],
    ]);
    expect(await readSettlement(id)).toMatchObject({
      status: "SETTLED",
      rejectedUsers: [{ userId: b.userId, reason: "INSUFFICIENT_BALANCE" }],
    });
  });

  it("試行・停滞・期限切れを、金額と利用者を除いて記録する", async () => {
    const { id } = await createSale({ quantity: 2, endsAt: new Date(Date.now() + 3 * DAY_MS) });
    const buyer = await createPayer();
    const { settlementId } = await buyer.buyNow(id);
    points.interceptDebit = () => problem(503, "SERVICE_UNAVAILABLE");
    const logs: LogEntry[] = [];
    const metrics: MetricEntry[] = [];
    const runRecordedAlarm = () =>
      runInDurableObject(env.AUCTION_ROOMS.getByName(id), (_, state) =>
        new AuctionRoom(state, env, {
          ...createAuctionRoomDependencies(env),
          logger: { log: (entry) => logs.push(entry) },
          metrics: { record: (entry) => metrics.push(entry) },
        }).alarm(),
      );

    await runRecordedAlarm();
    expect(metrics).toMatchObject([
      { event: "SETTLEMENT", outcome: "UNKNOWN", resourceStatus: "DEBITING" },
    ]);
    wait(10 * MINUTE_MS);
    await runRecordedAlarm();
    expect(metrics.slice(1)).toMatchObject([
      { event: "SETTLEMENT", outcome: "UNKNOWN", resourceStatus: "DEBITING" },
      { event: "SETTLEMENT_STALLED", resourceStatus: "DEBITING", delaySeconds: 600 },
    ]);
    wait(DAY_MS - 10 * MINUTE_MS);
    await runRecordedAlarm();
    expect(metrics.slice(3)).toMatchObject([
      {
        event: "SETTLEMENT_EXPIRED",
        resourceStatus: "SETTLEMENT_FAILED",
        delaySeconds: DAY_MS / SECOND_MS,
      },
    ]);

    const settlementLogs = logs.filter(({ event }) => event === "SETTLEMENT");
    expect(settlementLogs).toMatchObject([
      { level: "warn", correlationId: settlementId, outcome: "FAILED", code: "UNKNOWN" },
      { level: "warn", correlationId: settlementId, outcome: "FAILED", code: "UNKNOWN" },
      { level: "error", correlationId: settlementId, outcome: "FAILED", code: "EXPIRED" },
    ]);
    const recorded = JSON.stringify([logs, metrics]);
    for (const secret of [buyer.userId, buyer.pointsSubject, points.issued[0]!.accessToken]) {
      expect(recorded).not.toContain(secret);
    }
  });

  it("送る前に保存した試行時刻まで、別のアラームが同じ要求を重ねて送らない", async () => {
    const { id } = await createSale();
    const buyer = await createPayer();
    await buyer.buyNow(id);
    let attempts = 0;
    points.interceptDebit = async (process) => {
      attempts += 1;
      // 送信中にメモリから消えて、別のAuctionRoomがアラームを受けた場合に当たる。
      if (attempts === 1) {
        await runWithNewRooms(id, (createRoom) => createRoom().alarm());
      }
      return process();
    };

    await runAlarm(id);

    expect(attempts).toBe(1);
    expect(points.debits).toHaveLength(1);
  });

  it("保存する前に連携が解除された即時購入は、何も確保しない", async () => {
    const { id } = await createSale();
    const { userId, pointsConnectionId } = await createPayer();

    const result = await runWithNewRooms(
      id,
      (createRoom) =>
        createRoom().buyAuction({
          auctionId: id,
          userId,
          pointsConnectionId,
          idempotencyKey: nanoid(),
          quantity: 1,
        }),
      (commit) =>
        async (...args) => {
          await db
            .update(account)
            .set({ refreshToken: null })
            .where(eq(account.id, pointsConnectionId));
          return commit(...args);
        },
    );

    expect(result).toMatchObject({ outcome: "REJECTED", code: "POINTS_LINK_REQUIRED" });
    expect(await listSettlements(id)).toEqual([]);
    expect(await readAuction(id)).toMatchObject({ version: 1 });
  });
});
