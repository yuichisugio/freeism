import { env } from "cloudflare:workers";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import * as v from "valibot";

import { auctionEventSchema } from "../../../shared/contracts/auction-events.ts";
import { AuctionRoomClient } from "../../infrastructure/auction-room/auction-room-client.ts";
import { auction } from "../../infrastructure/db/schema/auction.ts";
import { account } from "../../infrastructure/db/schema/auth.ts";
import { autoBid, bid } from "../../infrastructure/db/schema/bid.ts";
import { notification } from "../../infrastructure/db/schema/notification.ts";
import { createLogger } from "../../infrastructure/observability/logger.ts";
import type { BidRequest, BuyNowRequest } from "../../usecases/ports/auction-rooms.ts";
import { createUser } from "./auth.ts";
import { auctionFactory, pointsConnectionFactory } from "./factories.ts";

const db = drizzle(env.DB);

/** AuctionRoomを、HTTPのAPIと同じ入口から呼ぶ。 */
export const auctionRooms = new AuctionRoomClient(env.AUCTION_ROOMS, createLogger(env.APP_ENV));

/** 出品者と、既定では開催中のオークションを作る。 */
export async function createAuction(
  overrides: Partial<typeof auction.$inferInsert> = {},
): Promise<typeof auction.$inferSelect> {
  const { id: sellerUserId } = await createUser();
  return auctionFactory.create({ sellerUserId, ...overrides });
}

/** 有効なPoints連携を持つ利用者を作り、本人として入札・即時購入する関数を返す。 */
export async function createBidder(
  name?: string,
  /** 実際に精算する場合は、偽のPointsが発行したトークンを持つ連携を作る。 */
  createConnection: (user: { userId: string }) => Promise<typeof account.$inferSelect> = (user) =>
    pointsConnectionFactory.create(user),
) {
  const { id: userId } = await createUser(name === undefined ? {} : { name });
  const { id: pointsConnectionId, accountId } = await createConnection({ userId });
  return {
    userId,
    pointsConnectionId,
    /** 接続先での本人の`sub`。 */
    pointsSubject: accountId,
    placeBid: (auctionId: string, order: Partial<BidRequest>) =>
      auctionRooms.placeBid({
        auctionId,
        userId,
        pointsConnectionId,
        idempotencyKey: nanoid(),
        quantity: 1,
        ...order,
      }),
    buyNow: (auctionId: string, order: Partial<BuyNowRequest> = {}) =>
      auctionRooms.buyAuction({
        auctionId,
        userId,
        pointsConnectionId,
        idempotencyKey: nanoid(),
        quantity: 1,
        ...order,
      }),
  };
}

export async function readAuction(auctionId: string) {
  return (await db.select().from(auction).where(eq(auction.id, auctionId)).get())!;
}

/** 入札を、受理した順に`利用者ID`・種類・数量・価格刻みの個数で返す。 */
export async function listBids(auctionId: string) {
  const rows = await db
    .select({
      userId: account.userId,
      bidType: bid.bidType,
      quantity: bid.quantity,
      priceTickCount: bid.priceTickCount,
    })
    .from(bid)
    .innerJoin(account, eq(account.id, bid.pointsConnectionId))
    .where(eq(bid.auctionId, auctionId))
    .orderBy(asc(bid.reachedSequence));
  return rows.map(({ userId, bidType, quantity, priceTickCount }) => [
    userId,
    bidType,
    quantity,
    priceTickCount.toFixed(),
  ]);
}

export function listAutoBids(auctionId: string) {
  return db.select().from(autoBid).where(eq(autoBid.auctionId, auctionId));
}

/** 受信した通知の種類を、名前の順に返す。 */
export async function listNotificationTypes(recipientUserId: string) {
  const rows = await db
    .select({ notificationType: notification.notificationType })
    .from(notification)
    .where(eq(notification.recipientUserId, recipientUserId));
  return rows.map(({ notificationType }) => notificationType).toSorted();
}

/** 購読を始め、届いた出来事を`version`と合わせてためる配列を返す。 */
export async function subscribe(auctionId: string) {
  const { webSocket } = await auctionRooms.connect(
    auctionId,
    new Request("http://auction-room/", { headers: { Upgrade: "websocket" } }),
  );
  const received: Record<string, unknown>[] = [];
  webSocket!.addEventListener("message", ({ data: message }) => {
    const { version, data } = v.parse(auctionEventSchema, JSON.parse(String(message)));
    received.push({ version, ...data });
  });
  webSocket!.accept();
  return received;
}
