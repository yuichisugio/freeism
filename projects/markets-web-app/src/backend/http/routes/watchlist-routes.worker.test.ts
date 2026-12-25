import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import { watchlist } from "../../infrastructure/db/schema/watchlist.ts";
import { createSignedInUser, createUser } from "../../test/support/auth.ts";
import { auctionFactory } from "../../test/support/factories.ts";

/**
 * ウォッチリストの追加と解除のAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#一覧と詳細のapi
 */

const db = drizzle(env.DB);

function send(method: "PUT" | "DELETE", auctionId: string, headers?: Headers) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Origin", env.APP_ORIGIN);
  if (method === "PUT") requestHeaders.set("Content-Type", "application/json");
  return exports.default.fetch(
    new Request(`${env.APP_ORIGIN}/api/v1/me/watchlist/${auctionId}`, {
      method,
      headers: requestHeaders,
      ...(method === "PUT" && { body: "{}" }),
    }),
  );
}

async function createAuction() {
  const { id: sellerUserId } = await createUser();
  return auctionFactory.create({ sellerUserId });
}

function listWatchers(auctionId: string) {
  return db.select().from(watchlist).where(eq(watchlist.auctionId, auctionId));
}

describe("addWatchlistItem", () => {
  it("本人のウォッチリストへ1件だけ追加し、登録済みでも204を返す", async () => {
    const [{ userId, headers }, auction] = await Promise.all([
      createSignedInUser(),
      createAuction(),
    ]);

    const first = await send("PUT", auction.id, headers);
    expect(first.status).toBe(204);
    expect(await first.text()).toBe("");
    const saved = await listWatchers(auction.id);
    expect(saved).toMatchObject([{ userId, auctionId: auction.id }]);

    expect((await send("PUT", auction.id, headers)).status).toBe(204);
    expect(await listWatchers(auction.id)).toEqual(saved);
  });

  it("存在しないオークションでは404を返す", async () => {
    const { headers } = await createSignedInUser();
    const response = await send("PUT", nanoid(), headers);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
  });
});

describe("removeWatchlistItem", () => {
  it("本人の登録だけを解除し、登録がなくても204を返す", async () => {
    const [viewer, other, auction, kept] = await Promise.all([
      createSignedInUser(),
      createSignedInUser(),
      createAuction(),
      createAuction(),
    ]);
    for (const { headers } of [viewer, other]) await send("PUT", auction.id, headers);
    await send("PUT", kept.id, viewer.headers);

    for (let count = 0; count < 2; count += 1) {
      expect((await send("DELETE", auction.id, viewer.headers)).status).toBe(204);
    }

    expect(await listWatchers(auction.id)).toMatchObject([{ userId: other.userId }]);
    expect(await listWatchers(kept.id)).toMatchObject([{ userId: viewer.userId }]);
  });
});

it.each(["PUT", "DELETE"] as const)(
  "%sは、ログインと利用中のアカウントを必要とする",
  async (method) => {
    const [auction, closed] = await Promise.all([
      createAuction(),
      createSignedInUser({ profileStatus: "CLOSED" }),
    ]);

    expect((await send(method, auction.id)).status).toBe(401);
    const response = await send(method, auction.id, closed.headers);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
    expect(await listWatchers(auction.id)).toEqual([]);
  },
);
