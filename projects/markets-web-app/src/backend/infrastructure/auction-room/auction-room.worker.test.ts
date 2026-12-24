import BigNumber from "bignumber.js";
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createAuctionRoomDependencies } from "../../app.ts";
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
import {
  bidFactory,
  pointsConnectionFactory,
  settlementFactory,
} from "../../test/support/factories.ts";
import type { AuctionRoomRepository } from "../../usecases/ports/auction-room-repository.ts";
import { D1AuctionRoomRepository } from "../db/repositories/auction-room-repository.ts";
import { auction } from "../db/schema/auction.ts";
import { account, user } from "../db/schema/auth.ts";
import { autoBid, bid } from "../db/schema/bid.ts";
import { idempotencyResult } from "../db/schema/idempotency-result.ts";
import { AuctionRoom } from "./auction-room.ts";

/**
 * 開始・終了・取消とアラーム、確定の失敗からの復旧、変更の配信を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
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

function getAlarm(auctionId: string) {
  return runInDurableObject(env.AUCTION_ROOMS.getByName(auctionId), (_, { storage }) =>
    storage.getAlarm(),
  );
}

function runAlarm(auctionId: string) {
  return runDurableObjectAlarm(env.AUCTION_ROOMS.getByName(auctionId));
}

/** 開始の1分前のオークションを作り、開始と終了の時刻を返す。 */
function createScheduled() {
  const now = Date.now();
  return createAuction({
    status: "SCHEDULED",
    startsAt: new Date(now + MINUTE_MS),
    endsAt: new Date(now + 2 * MINUTE_MS),
  });
}

describe("開始と終了", () => {
  it("アラームで開始し、終了時刻のアラームを設定して、終了する", async () => {
    const { id, sellerUserId, startsAt, endsAt } = await createScheduled();
    const bidder = await createBidder();
    await auctionRooms.wake(id);
    expect(await getAlarm(id)).toBe(startsAt.getTime());
    const received = await subscribe(id);

    setNow(startsAt);
    await runAlarm(id);
    expect(await readAuction(id)).toMatchObject({ status: "OPEN", version: 2 });
    expect(await getAlarm(id)).toBe(endsAt.getTime());
    await bidder.placeBid(id, { priceTickCount: "1" });

    setNow(endsAt);
    await runAlarm(id);
    expect(await readAuction(id)).toMatchObject({ status: "CLOSING", version: 4 });
    expect(await getAlarm(id)).toBeNull();
    expect(await listNotificationTypes(sellerUserId)).toEqual(["AUCTION_CLOSED"]);
    expect(await listNotificationTypes(bidder.userId)).toEqual(["AUCTION_CLOSED"]);
    await expect
      .poll(() => received)
      .toMatchObject([
        { eventType: "STATUS_CHANGED", version: 2, status: "OPEN" },
        { eventType: "BID", version: 3, userId: bidder.userId },
        { eventType: "STATUS_CHANGED", version: 4, status: "CLOSING" },
      ]);
  });

  it("停止していた間に両方の時刻を過ぎたら、開始してから終了する", async () => {
    const { id, endsAt } = await createScheduled();
    const received = await subscribe(id);

    setNow(endsAt);
    await auctionRooms.wake(id);

    expect(await readAuction(id)).toMatchObject({ status: "CLOSING", version: 3 });
    await expect
      .poll(() => received)
      .toMatchObject([
        { version: 2, status: "OPEN" },
        { version: 3, status: "CLOSING" },
      ]);
  });

  it("早く起きたら何も変えず、次の時刻へ設定し直す", async () => {
    const { id, endsAt } = await createAuction();
    await auctionRooms.wake(id);
    await runAlarm(id);
    expect(await readAuction(id)).toMatchObject({ status: "OPEN", version: 1 });
    expect(await getAlarm(id)).toBe(endsAt.getTime());
  });

  it("メモリから消えた後も、D1の現在の状態から続ける", async () => {
    const { id, endsAt } = await createAuction();
    const [first, second] = [await createBidder(), await createBidder()];
    await first.placeBid(id, { autoBidMaxTickCount: "10" });
    await evictDurableObject(env.AUCTION_ROOMS.getByName(id));

    expect(await second.placeBid(id, { priceTickCount: "4" })).toMatchObject({ version: 3 });
    expect((await listBids(id)).at(-1)).toEqual([first.userId, "AUTO", 1, "5"]);

    await evictDurableObject(env.AUCTION_ROOMS.getByName(id));
    setNow(endsAt);
    await runAlarm(id);
    expect(await readAuction(id)).toMatchObject({ status: "CLOSING" });
  });

  it("即時購入の結果を待つ間は終了時刻を過ぎても終了せず、アラームも設定しない", async () => {
    const { id, endsAt } = await createAuction({ quantity: 2 });
    const { pointsConnectionId } = await createBidder();
    await settlementFactory.create({ auctionId: id, pointsConnectionId, quantity: 1 });

    setNow(endsAt);
    await auctionRooms.wake(id);

    expect(await readAuction(id)).toMatchObject({ status: "OPEN", version: 1 });
    expect(await getAlarm(id)).toBeNull();
  });

  it("延長した入札の後は、延びた終了時刻のアラームに変える", async () => {
    const endsAt = new Date(Date.now() + MINUTE_MS);
    const { id } = await createAuction({
      endsAt,
      extensionThresholdSeconds: 60,
      extensionDurationSeconds: 60,
      maxExtensions: 1,
    });
    const received = await subscribe(id);
    expect(await getAlarm(id)).toBe(endsAt.getTime());

    await (await createBidder()).placeBid(id, { priceTickCount: "1" });

    expect(await getAlarm(id)).toBe(endsAt.getTime() + MINUTE_MS);
    await expect
      .poll(() => received)
      .toMatchObject([
        { eventType: "BID", version: 2 },
        { eventType: "EXTENDED", version: 2, extensionCount: 1 },
      ]);
  });
});

// --------------------------------------------------

describe("取消", () => {
  it("開始前の取消を知らせると、確定した内容を配信し、アラームを消す", async () => {
    const { id } = await createScheduled();
    const received = await subscribe(id);
    await db.update(auction).set({ status: "CANCELLED", version: 2 }).where(eq(auction.id, id));

    await auctionRooms.notifyCancelled(id);

    await expect
      .poll(() => received)
      .toEqual([{ eventType: "STATUS_CHANGED", version: 2, status: "CANCELLED" }]);
    expect(await getAlarm(id)).toBeNull();
  });

  it("開催中の取消で、入札を残したまま、出品者と入札者へ知らせて配信する", async () => {
    const { id, sellerUserId } = await createAuction();
    const [first, second] = [await createBidder(), await createBidder()];
    await first.placeBid(id, { autoBidMaxTickCount: "10" });
    await second.placeBid(id, { priceTickCount: "4" });
    const received = await subscribe(id);

    expect(await auctionRooms.cancelOpenAuction(id)).toEqual({ auctionId: id, version: 4 });

    expect(await readAuction(id)).toMatchObject({ status: "CANCELLED", version: 4 });
    expect(await listBids(id)).toHaveLength(3);
    expect(await listAutoBids(id)).toHaveLength(1);
    expect(await getAlarm(id)).toBeNull();
    for (const userId of [sellerUserId, first.userId, second.userId]) {
      expect(await listNotificationTypes(userId)).toEqual(["AUCTION_CANCELLED"]);
    }
    await expect.poll(() => received).toMatchObject([{ version: 4, status: "CANCELLED" }]);
  });

  it("終了時刻を過ぎた取消は、終了を先に確定して拒否する", async () => {
    const { id, endsAt } = await createAuction();
    setNow(endsAt);
    await expect(auctionRooms.cancelOpenAuction(id)).rejects.toMatchObject({
      code: "AUCTION_NOT_OPEN",
    });
    expect(await readAuction(id)).toMatchObject({ status: "CLOSING" });
  });
});

// --------------------------------------------------

describe("確定の失敗", () => {
  /** 指定したリポジトリを使うAuctionRoomを、本物のDurable Objectの中で動かす。 */
  function runWithRepository<Result>(
    auctionId: string,
    createRepository: (rooms: AuctionRoomRepository) => Partial<AuctionRoomRepository>,
    run: (room: AuctionRoom) => Promise<Result>,
  ) {
    return runInDurableObject(env.AUCTION_ROOMS.getByName(auctionId), (_, state) => {
      const dependencies = createAuctionRoomDependencies(env);
      const { rooms } = dependencies;
      const original: AuctionRoomRepository = {
        get: (...args) => rooms.get(...args),
        getStandings: (...args) => rooms.getStandings(...args),
        findPayerName: (...args) => rooms.findPayerName(...args),
        commit: (...args) => rooms.commit(...args),
      };
      return run(
        new AuctionRoom(state, env, {
          ...dependencies,
          rooms: { ...original, ...createRepository(original) },
        }),
      );
    });
  }

  /** `batch()`を保存した後に、応答だけを1回失うD1。 */
  function createDatabaseLosingResponse(): D1Database {
    let isLost = false;
    return new Proxy(env.DB, {
      get(target, property) {
        if (property !== "batch") {
          const value: unknown = Reflect.get(target, property);
          return typeof value === "function" ? value.bind(target) : value;
        }
        return async (statements: D1PreparedStatement[]) => {
          const results = await target.batch(statements);
          // 読み取りだけの`batch()`は、書き込んだ行がない。
          if (isLost || results.every(({ meta }) => meta.rows_written === 0)) return results;
          isLost = true;
          throw new Error("D1_ERROR: Network connection lost.");
        };
      },
    });
  }

  it("確定の応答だけを失っても、保存した結果を返して配信し、重ねて確定しない", async () => {
    const { id } = await createAuction();
    const { userId, pointsConnectionId } = await createBidder();
    const received = await subscribe(id);

    const result = await runWithRepository(
      id,
      () => {
        const rooms = new D1AuctionRoomRepository(drizzle(createDatabaseLosingResponse()));
        return { commit: (...args) => rooms.commit(...args) };
      },
      (room) =>
        room.placeBid({
          auctionId: id,
          userId,
          pointsConnectionId,
          idempotencyKey: nanoid(),
          quantity: 1,
          priceTickCount: "1",
        }),
    );

    expect(result).toMatchObject({ outcome: "SUCCEEDED", data: { version: 2 } });
    expect(await listBids(id)).toHaveLength(1);
    await expect.poll(() => received).toMatchObject([{ eventType: "BID", version: 2 }]);
  });

  it("保存せずに失敗したら、結果を残さず、待っていた次の入札を現在の状態から処理する", async () => {
    const { id } = await createAuction();
    const [first, second] = [await createBidder(), await createBidder()];
    let isFailed = false;
    const requestOf = ({ userId, pointsConnectionId }: typeof first) => ({
      auctionId: id,
      userId,
      pointsConnectionId,
      idempotencyKey: nanoid(),
      quantity: 1,
      priceTickCount: "1",
    });

    const results = await runWithRepository(
      id,
      (rooms) => ({
        commit: async (...args) => {
          if (isFailed) return rooms.commit(...args);
          isFailed = true;
          throw new Error("D1_ERROR: secret value");
        },
      }),
      (room) =>
        Promise.all([
          room.placeBid(requestOf(first)).catch((error: unknown) => String(error)),
          room.placeBid(requestOf(second)),
        ]),
    );

    // 失敗の内容は、AuctionRoomの外へ出さない。
    expect(results).toEqual([
      "Error: AuctionRoom failed",
      {
        outcome: "SUCCEEDED",
        data: { version: 2, acceptedPriceTickCount: "1", quantity: 1 },
      },
    ]);
    expect(await listBids(id)).toEqual([[second.userId, "MANUAL", 1, "1"]]);
    expect(
      await db
        .select()
        .from(idempotencyResult)
        .where(eq(idempotencyResult.actorUserId, first.userId)),
    ).toEqual([]);
  });

  it("保存せずに失敗した開始を、同じversionへ進めた開始前の編集と取り違えない", async () => {
    const { id } = await createScheduled();
    const current = await createAuctionRoomDependencies(env).rooms.get(id);
    // 開始の確定を保存せずに失敗し、その間に出品者の編集がversionを2へ進めたD1。
    const database = new Proxy(env.DB, {
      get(target, property) {
        if (property === "batch") {
          return async () => {
            await db.update(auction).set({ title: "編集後", version: 2 }).where(eq(auction.id, id));
            throw new Error("D1_ERROR: Network connection lost.");
          };
        }
        const value: unknown = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    await expect(
      new D1AuctionRoomRepository(drizzle(database)).commit(current, {
        nextVersion: 2,
        decidedAt: new Date(),
        status: "OPEN",
      }),
    ).rejects.toThrow();
    expect(await readAuction(id)).toMatchObject({ status: "SCHEDULED", version: 2 });
  });

  it("計算してから確定するまでに名義を解除されたら、何も保存せずに拒否する", async () => {
    const { id } = await createAuction();
    const { userId, pointsConnectionId } = await createBidder();

    const result = await runWithRepository(
      id,
      (rooms) => ({
        commit: async (...args) => {
          await db
            .update(account)
            .set({ refreshToken: null })
            .where(eq(account.id, pointsConnectionId));
          return rooms.commit(...args);
        },
      }),
      (room) =>
        room.placeBid({
          auctionId: id,
          userId,
          pointsConnectionId,
          idempotencyKey: nanoid(),
          quantity: 1,
          autoBidMaxTickCount: "10",
        }),
    );

    expect(result).toMatchObject({ outcome: "REJECTED", code: "POINTS_LINK_REQUIRED" });
    expect(await listBids(id)).toEqual([]);
    expect(await listAutoBids(id)).toEqual([]);
    expect(await readAuction(id)).toMatchObject({ version: 1 });
  });

  it("開始の直前に編集されたら、開始を配信せず、編集後の開始時刻から判定し直す", async () => {
    const { id, startsAt } = await createScheduled();
    const received = await subscribe(id);
    const editedStartsAt = new Date(startsAt.getTime() + 1_000);

    setNow(startsAt);
    await runWithRepository(
      id,
      (rooms) => ({
        commit: async (current, change) => {
          await db
            .update(auction)
            .set({ startsAt: editedStartsAt, version: 2 })
            .where(eq(auction.id, id));
          return rooms.commit(current, change);
        },
      }),
      (room) => room.wake(),
    );
    expect(await readAuction(id)).toMatchObject({ status: "SCHEDULED", version: 2 });
    expect(await getAlarm(id)).toBe(editedStartsAt.getTime());

    setNow(editedStartsAt);
    await auctionRooms.wake(id);
    await expect.poll(() => received).toMatchObject([{ version: 3, status: "OPEN" }]);
  });

  it("前の入札を確定し終えるまで、次の入札の判定を始めない", async () => {
    const { id } = await createAuction();
    const bidders = [await createBidder(), await createBidder()];
    const steps: string[] = [];

    await runWithRepository(
      id,
      (rooms) => ({
        getStandings: (...args) => {
          steps.push("判定");
          return rooms.getStandings(...args);
        },
        commit: async (...args) => {
          const isCommitted = await rooms.commit(...args);
          steps.push("確定");
          return isCommitted;
        },
      }),
      (room) =>
        Promise.all(
          bidders.map(({ userId, pointsConnectionId }, index) =>
            room.placeBid({
              auctionId: id,
              userId,
              pointsConnectionId,
              idempotencyKey: nanoid(),
              quantity: 1,
              priceTickCount: String(index + 1),
            }),
          ),
        ),
    );

    expect(steps).toEqual(["判定", "確定", "判定", "確定"]);
  });

  it("アラームの処理の失敗は、標準の再試行に任せるため例外にする", async () => {
    const { id, endsAt } = await createAuction();
    setNow(endsAt);

    await expect(
      runWithRepository(
        id,
        () => ({ commit: () => Promise.reject(new Error("D1_ERROR")) }),
        (room) => room.alarm(),
      ),
    ).rejects.toThrow("AuctionRoom failed");
    expect(await readAuction(id)).toMatchObject({ status: "OPEN" });

    await auctionRooms.wake(id);
    expect(await readAuction(id)).toMatchObject({ status: "CLOSING" });
  });

  it("アラームの設定だけに失敗しても、確定した入札は成功のままにする", async () => {
    const { id } = await createAuction();
    const { userId, pointsConnectionId } = await createBidder();

    const result = await runInDurableObject(env.AUCTION_ROOMS.getByName(id), async (_, state) => {
      const setAlarm = vi
        .spyOn(state.storage, "setAlarm")
        .mockRejectedValueOnce(new Error("storage"));
      const room = new AuctionRoom(state, env, createAuctionRoomDependencies(env));
      const placed = await room.placeBid({
        auctionId: id,
        userId,
        pointsConnectionId,
        idempotencyKey: nanoid(),
        quantity: 1,
        priceTickCount: "1",
      });
      setAlarm.mockRestore();
      return placed;
    });

    expect(result).toMatchObject({ outcome: "SUCCEEDED" });
    expect(await readAuction(id)).toMatchObject({ version: 2 });
  });
});

// --------------------------------------------------

it("数百人の自動入札が同時に上がる入札も、1つの原子処理で保存する", async () => {
  const autoBidderCount = 300;
  const { id } = await createAuction({ quantity: autoBidderCount });
  const bidder = await createBidder();
  await createAutoBidders(id, autoBidderCount);

  expect(await bidder.placeBid(id, { priceTickCount: "5" })).toMatchObject({ version: 2 });

  // 枠は自動入札の人数分なので、全員が5に1を足した額へ上がり、手動の人だけが外れる。
  const bids = await listBids(id);
  expect(bids).toHaveLength(2 * autoBidderCount + 1);
  expect(bids[autoBidderCount]).toEqual([bidder.userId, "MANUAL", 1, "5"]);
  expect(
    bids.slice(autoBidderCount + 1).every(([, type, , price]) => type === "AUTO" && price === "6"),
  ).toBe(true);
  expect((await readAuction(id)).currentPrice.toFixed()).toBe("6");
});

/** 額0の入札と、上限100の自動入札を持つ利用者を、まとめて作る。 */
async function createAutoBidders(auctionId: string, count: number) {
  const now = new Date();
  for (let index = 0; index < count; index++) {
    const userId = `auto-${index}`;
    await db.batch([
      db.insert(user).values({ id: userId, name: userId, email: `${userId}@users.invalid` }),
      db.insert(account).values(pointsConnectionFactory.build({ id: userId, userId })),
      db.insert(autoBid).values({
        auctionId,
        userId,
        autoBidMaxTickCount: new BigNumber(100),
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(bid).values(
        bidFactory.build({
          auctionId,
          pointsConnectionId: userId,
          bidType: "AUTO",
          priceTickCount: new BigNumber(0),
          reachedSequence: index + 1,
        }),
      ),
    ]);
  }
}
