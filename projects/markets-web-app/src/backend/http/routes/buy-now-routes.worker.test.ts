import BigNumber from "bignumber.js";
import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { expect, it } from "vite-plus/test";

import { settlement } from "../../infrastructure/db/schema/settlement.ts";
import { createSignedInUser } from "../../test/support/auth.ts";
import { createAuction, readAuction } from "../../test/support/bidding.ts";
import { pointsConnectionFactory, settlementFactory } from "../../test/support/factories.ts";

/**
 * 即時購入のAPIを確かめる。
 * 引き落としの結果と販売の再開は、AuctionRoomのテストで確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#即時購入api
 */

const db = drizzle(env.DB);
const BUY_NOW_PRICE = new BigNumber(100);

/** ログイン済みの本人と有効なPoints連携を作り、即時購入を送る関数を返す。 */
async function createBuyer() {
  const { userId, headers: userHeaders } = await createSignedInUser();
  const { id: pointsConnectionId } = await pointsConnectionFactory.create({ userId });
  const buy = (auctionId: string, body: object, idempotencyKey: string | null = nanoid()) => {
    const headers = new Headers(userHeaders);
    headers.set("Origin", env.APP_ORIGIN);
    headers.set("Content-Type", "application/json");
    if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
    return exports.default.fetch(
      new Request(`${env.APP_ORIGIN}/api/v1/auctions/${auctionId}/buy-now`, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
    );
  };
  return { userId, pointsConnectionId, buy };
}

async function readRejection(response: Response) {
  const { code } = await response.json<{ code: string }>();
  return [response.status, code];
}

function listSettlements(auctionId: string) {
  return db.select().from(settlement).where(eq(settlement.auctionId, auctionId));
}

it("全数量を確保し、同じキーの再送には初回と同じ精算を202で返す", async () => {
  const { id } = await createAuction({ quantity: 3, buyNowPriceTickCount: BUY_NOW_PRICE });
  const { pointsConnectionId, buy } = await createBuyer();
  const order = { pointsConnectionId, quantity: 2 };

  const settlementIds: string[] = [];
  for (let count = 0; count < 2; count++) {
    const response = await buy(id, order, "key");
    expect(response.status).toBe(202);
    settlementIds.push(
      (await response.json<{ data: { settlementId: string } }>()).data.settlementId,
    );
  }

  expect(await listSettlements(id)).toMatchObject([
    { id: settlementIds[0], pointsConnectionId, quantity: 2 },
  ]);
  expect(settlementIds[1]).toBe(settlementIds[0]);
  expect(await readRejection(await buy(id, { ...order, quantity: 1 }, "key"))).toEqual([
    409,
    "IDEMPOTENCY_KEY_REUSED",
  ]);
});

it("購入できない理由を、それぞれのコードで拒否し、何も確保しない", async () => {
  const { userId, pointsConnectionId, buy } = await createBuyer();
  const order = { pointsConnectionId, quantity: 1 };
  const buyNow = { quantity: 2, buyNowPriceTickCount: BUY_NOW_PRICE };
  const withoutPrice = await createAuction({ quantity: 2 });
  const own = await createAuction({ ...buyNow, sellerUserId: userId });
  const closed = await createAuction({ ...buyNow, status: "CLOSING" });
  const partlySold = await createAuction(buyNow);
  const pending = await createAuction(buyNow);
  const { id: soldConnectionId } = await pointsConnectionFactory.create({ userId });
  const sold = { pointsConnectionId: soldConnectionId, quantity: 1 };
  await settlementFactory.create({ ...sold, auctionId: partlySold.id, status: "SETTLED" });
  await settlementFactory.create({ ...sold, auctionId: pending.id, status: "DEBITING" });

  const rejectionOf = async (auctionId: string, body: object) =>
    readRejection(await buy(auctionId, body));
  expect(await rejectionOf(withoutPrice.id, order)).toEqual([409, "BUY_NOW_UNAVAILABLE"]);
  expect(await rejectionOf(own.id, order)).toEqual([403, "SELLER_CANNOT_BID"]);
  expect(await rejectionOf(closed.id, order)).toEqual([409, "AUCTION_NOT_OPEN"]);
  expect(await rejectionOf(pending.id, order)).toEqual([409, "BUY_NOW_PENDING"]);
  expect(await rejectionOf(partlySold.id, { ...sold, quantity: 2 })).toEqual([
    409,
    "BUY_NOW_QUANTITY_UNAVAILABLE",
  ]);
  expect(await rejectionOf(partlySold.id, { ...sold, quantity: 3 })).toEqual([
    422,
    "INVALID_QUANTITY",
  ]);
  // 前の即時購入で固定した名義と違う名義では買えない。
  expect(await rejectionOf(partlySold.id, order)).toEqual([403, "POINTS_LINK_REQUIRED"]);
  expect(await rejectionOf(nanoid(), order)).toEqual([404, "RESOURCE_NOT_FOUND"]);

  expect(await readAuction(partlySold.id)).toMatchObject({ version: 1 });
  expect(await listSettlements(partlySold.id)).toHaveLength(1);
});

it("書式の誤りとIdempotency-Keyのない要求を拒否する", async () => {
  const { id } = await createAuction({ buyNowPriceTickCount: BUY_NOW_PRICE });
  const { pointsConnectionId, buy } = await createBuyer();

  expect(await readRejection(await buy(id, { pointsConnectionId, quantity: 0 }))).toEqual([
    422,
    "VALIDATION_FAILED",
  ]);
  expect((await buy(id, { pointsConnectionId, quantity: 1 }, null)).status).toBe(400);
  expect(await listSettlements(id)).toEqual([]);
});
