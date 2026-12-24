import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import BigNumber from "bignumber.js";
import { env } from "cloudflare:workers";
import * as v from "valibot";
import { expect, it } from "vite-plus/test";

import { auctionEventSchema } from "../../../shared/contracts/auction-events.ts";
import { createUser } from "../../test/support/auth.ts";
import { auctionFactory } from "../../test/support/factories.ts";
import type {
  AuctionEventData,
  AuctionUpdate,
} from "../../usecases/ports/auction-event-publisher.ts";
import { AuctionSubscribers } from "./auction-subscribers.ts";

/**
 * 購読の受け付けと、購読者への配信を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
 */

const OCCURRED_AT = new Date("2026-07-11T12:00:00.000Z");

/** 1つのAuctionRoomと、そこへつなぐ関数・配信する関数を用意する。 */
async function setUpRoom() {
  const { id: sellerUserId } = await createUser();
  const { id: auctionId } = await auctionFactory.create({ sellerUserId });
  const room = env.AUCTION_ROOMS.getByName(auctionId);
  const connect = async () => {
    const response = await room.fetch("http://auction-room/", {
      headers: { Upgrade: "websocket" },
    });
    return response.webSocket!;
  };
  return {
    auctionId,
    room,
    connect,
    /** 購読を始め、届いたイベントをためる配列を返す。 */
    subscribe: async () => {
      const webSocket = await connect();
      const received: unknown[] = [];
      webSocket.addEventListener("message", ({ data }) => {
        received.push(JSON.parse(String(data)));
      });
      webSocket.accept();
      return { webSocket, received };
    },
    publish: (events: AuctionEventData[], overrides: Partial<AuctionUpdate> = {}) =>
      runInDurableObject(room, (_, state) =>
        new AuctionSubscribers(state).publish({
          auctionId,
          version: 43,
          occurredAt: OCCURRED_AT,
          events,
          ...overrides,
        }),
      ),
  };
}

const bidEvent = {
  eventType: "BID",
  userId: "bidder",
  name: "Example Bidder",
  reachedSequence: 12,
  priceTickCount: new BigNumber("16"),
  quantity: 2,
  bidType: "AUTO",
} as const;

it("1回のコミットの出来事を、起きた順に同じversionで全員へ送る", async () => {
  const { auctionId, subscribe, publish } = await setUpRoom();
  const subscribers = [await subscribe(), await subscribe()];

  await publish([
    bidEvent,
    { eventType: "EXTENDED", endsAt: new Date("2026-07-11T12:05:00.000Z"), extensionCount: 1 },
    { eventType: "STATUS_CHANGED", status: "CLOSING" },
    { eventType: "QUANTITY_CHANGED", remainingQuantity: 3, buyNowPending: true },
  ]);

  const common = {
    type: "AUCTION_UPDATED",
    auctionId,
    version: 43,
    occurredAt: "2026-07-11T12:00:00.000Z",
  };
  for (const { received } of subscribers) {
    await expect.poll(() => received).toHaveLength(4);
    expect(received).toEqual([
      { ...common, data: { ...bidEvent, priceTickCount: "16" } },
      {
        ...common,
        data: { eventType: "EXTENDED", endsAt: "2026-07-11T12:05:00.000Z", extensionCount: 1 },
      },
      { ...common, data: { eventType: "STATUS_CHANGED", status: "CLOSING" } },
      {
        ...common,
        data: { eventType: "QUANTITY_CHANGED", remainingQuantity: 3, buyNowPending: true },
      },
    ]);
    // 画面が受け取る型の定義とも一致する。
    for (const event of received) v.assert(auctionEventSchema, event);
  }
});

it("渡された値に非公開の項目が混ざっていても、公開する項目だけを4KiB以下で送る", async () => {
  const { subscribe, publish } = await setUpRoom();
  const { received } = await subscribe();
  const bid = {
    ...bidEvent,
    name: "😀".repeat(100),
    priceTickCount: new BigNumber("9".repeat(34)),
    autoBidMaxTickCount: "30",
    pointsConnectionId: "connection",
  };

  await publish([bid]);

  await expect.poll(() => received).toHaveLength(1);
  v.assert(auctionEventSchema, received[0]);
  expect(Buffer.byteLength(JSON.stringify(received[0]))).toBeLessThanOrEqual(4096);
  // 指数の表記にせず、全桁を送る。
  expect(received[0]).toHaveProperty("data.priceTickCount", "9".repeat(34));
});

it("Durable Objectが眠って起きた後も、つないだままの購読者へ送る", async () => {
  const { room, subscribe, publish } = await setUpRoom();
  const { received } = await subscribe();

  await evictDurableObject(room);
  await publish([bidEvent]);

  await expect.poll(() => received).toHaveLength(1);
});

it("閉じる途中や閉じた購読者がいても例外にせず、残りの購読者へ送る", async () => {
  const { room, connect, subscribe, publish } = await setUpRoom();
  // `accept()`を呼ばない接続は、サーバーが閉じても応答しないため、閉じる途中のまま残る。
  await connect();
  await runInDurableObject(room, (_, state) => state.getWebSockets()[0]!.close(1000));
  const { webSocket: leaving } = await subscribe();
  const { received } = await subscribe();
  leaving.close(1000);

  await publish([bidEvent]);

  await expect.poll(() => received).toHaveLength(1);
});

it("購読者がメッセージを送ると、その接続だけを閉じる", async () => {
  const { subscribe, publish } = await setUpRoom();
  const { webSocket: sender } = await subscribe();
  const { received } = await subscribe();
  const closeCodes: number[] = [];
  sender.addEventListener("close", ({ code }) => {
    closeCodes.push(code);
  });

  sender.send(JSON.stringify({ type: "PLACE_BID" }));

  await expect.poll(() => closeCodes).toEqual([1008]);
  await publish([bidEvent]);
  await expect.poll(() => received).toHaveLength(1);
});

it("購読者が接続を閉じると、すぐに正常な終了として閉じ終える", async () => {
  const { subscribe } = await setUpRoom();
  const { webSocket } = await subscribe();
  const closings: { code: number; wasClean: boolean }[] = [];
  webSocket.addEventListener("close", ({ code, wasClean }) => {
    closings.push({ code, wasClean });
  });

  webSocket.close(1000);

  await expect.poll(() => closings).toEqual([{ code: 1000, wasClean: true }]);
});
