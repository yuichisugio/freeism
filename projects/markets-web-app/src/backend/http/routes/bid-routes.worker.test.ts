import { listDurableObjectIds } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { expect, it } from "vite-plus/test";

import { user } from "../../infrastructure/db/schema/auth.ts";
import { createSignedInUser } from "../../test/support/auth.ts";
import { createAuction, listAutoBids, listBids, readAuction } from "../../test/support/bidding.ts";
import { pointsConnectionFactory } from "../../test/support/factories.ts";

/**
 * 入札と、自動入札の設定・取消のAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#入札api
 */

const db = drizzle(env.DB);

/** ログイン済みの本人と有効なPoints連携を作り、APIを呼ぶ関数を返す。 */
async function createBidder() {
  const { userId, headers } = await createSignedInUser();
  const { id: pointsConnectionId } = await pointsConnectionFactory.create({ userId });
  return {
    userId,
    pointsConnectionId,
    placeBid: (auctionId: string, body: object, idempotencyKey: string | null = nanoid()) =>
      send("POST", `${auctionId}/bids`, headers, body, idempotencyKey),
    deleteAutoBid: (auctionId: string) => send("DELETE", `${auctionId}/auto-bid`, headers),
  };
}

function send(
  method: string,
  path: string,
  userHeaders?: Headers,
  body?: object,
  idempotencyKey: string | null = null,
) {
  const headers = new Headers(userHeaders);
  headers.set("Origin", env.APP_ORIGIN);
  if (body) headers.set("Content-Type", "application/json");
  if (idempotencyKey) headers.set("Idempotency-Key", idempotencyKey);
  return exports.default.fetch(
    new Request(`${env.APP_ORIGIN}/api/v1/auctions/${path}`, {
      method,
      headers,
      body: body && JSON.stringify(body),
    }),
  );
}

async function readProblem(response: Response) {
  const { code, errors } = await response.json<{
    code: string;
    errors?: { field: string; code: string }[];
  }>();
  return {
    status: response.status,
    code,
    fields: errors?.map((error) => `${error.field}:${error.code}`),
  };
}

it("入札を受理し、同じキーの再送には初回と同じ結果を返す", async () => {
  const { id } = await createAuction();
  const bidder = await createBidder();
  const { pointsConnectionId } = bidder;
  const body = { pointsConnectionId, quantity: 1, priceTickCount: "3", autoBidMaxTickCount: "10" };

  for (let count = 0; count < 2; count++) {
    const response = await bidder.placeBid(id, body, "key");
    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toEqual({
      version: 2,
      acceptedPriceTickCount: "3",
      quantity: 1,
    });
  }
  expect(await listBids(id)).toEqual([[bidder.userId, "MANUAL", 1, "3"]]);

  expect(await readProblem(await bidder.placeBid(id, { ...body, quantity: 2 }, "key"))).toEqual({
    status: 409,
    code: "IDEMPOTENCY_KEY_REUSED",
  });
});

it("自動入札の上限を消し、設定がなくても204を返す", async () => {
  const { id } = await createAuction();
  const bidder = await createBidder();
  await bidder.placeBid(id, {
    pointsConnectionId: bidder.pointsConnectionId,
    quantity: 1,
    autoBidMaxTickCount: "10",
  });
  expect(await listAutoBids(id)).toHaveLength(1);

  expect((await bidder.deleteAutoBid(id)).status).toBe(204);
  expect((await bidder.deleteAutoBid(id)).status).toBe(204);
  expect(await listAutoBids(id)).toEqual([]);
});

it("AuctionRoomが返した業務の拒否を、対応する状態コードと項目で返す", async () => {
  const bidder = await createBidder();
  const { pointsConnectionId, userId } = bidder;
  const { id } = await createAuction();
  const own = await createAuction({ sellerUserId: userId });
  const closed = await createAuction({ status: "CLOSING" });
  const order = { pointsConnectionId, quantity: 1, priceTickCount: "1" };

  expect(await readProblem(await bidder.placeBid(own.id, order))).toEqual({
    status: 403,
    code: "SELLER_CANNOT_BID",
  });
  expect(await readProblem(await bidder.placeBid(closed.id, order))).toEqual({
    status: 409,
    code: "AUCTION_NOT_OPEN",
  });
  expect(await readProblem(await bidder.placeBid(id, { ...order, quantity: 2 }))).toEqual({
    status: 422,
    code: "INVALID_QUANTITY",
  });
  expect(
    await readProblem(await bidder.placeBid(id, { quantity: 1, priceTickCount: "1" })),
  ).toEqual({
    status: 422,
    code: "VALIDATION_FAILED",
    fields: ["pointsConnectionId:REQUIRED"],
  });
});

it("書式の誤りとIdempotency-Keyのない要求を、AuctionRoomへ渡さずに拒否する", async () => {
  const { id } = await createAuction();
  const bidder = await createBidder();
  const { pointsConnectionId } = bidder;
  const fieldsOf = async (body: object) =>
    (await readProblem(await bidder.placeBid(id, { pointsConnectionId, ...body }))).fields;

  expect(await fieldsOf({ quantity: 1 })).toEqual(["priceTickCount:REQUIRED"]);
  expect(await fieldsOf({ priceTickCount: "1" })).toEqual(["quantity:REQUIRED"]);
  expect(await fieldsOf({ quantity: 0, priceTickCount: "1" })).toEqual(["quantity:OUT_OF_RANGE"]);
  for (const priceTickCount of ["1.5", "-1", "01"]) {
    expect(await fieldsOf({ quantity: 1, priceTickCount })).toEqual([
      "priceTickCount:INVALID_FORMAT",
    ]);
  }
  const withoutKey = await bidder.placeBid(id, { quantity: 1, priceTickCount: "1" }, null);
  expect(withoutKey.status).toBe(400);

  const rooms = await listDurableObjectIds(env.AUCTION_ROOMS);
  expect(rooms.some((room) => room.equals(env.AUCTION_ROOMS.idFromName(id)))).toBe(false);
});

it("未ログイン・退会済みの本人と、存在しないオークションを拒否する", async () => {
  const { id } = await createAuction();
  const order = { quantity: 1, priceTickCount: "1" };
  const closedUser = await createBidder();
  await db.update(user).set({ profileStatus: "CLOSED" }).where(eq(user.id, closedUser.userId));
  const bidder = await createBidder();

  expect((await send("POST", `${id}/bids`, undefined, order, "key")).status).toBe(401);
  expect((await send("DELETE", `${id}/auto-bid`)).status).toBe(401);
  for (const response of [
    await closedUser.placeBid(id, order),
    await closedUser.deleteAutoBid(id),
  ]) {
    expect(await readProblem(response)).toEqual({ status: 403, code: "ACCOUNT_CLOSED" });
  }
  for (const response of [
    await bidder.placeBid("unknown", order),
    await bidder.deleteAutoBid("unknown"),
  ]) {
    expect(await readProblem(response)).toEqual({ status: 404, code: "RESOURCE_NOT_FOUND" });
  }
  expect(await readAuction(id)).toMatchObject({ version: 1 });
});
