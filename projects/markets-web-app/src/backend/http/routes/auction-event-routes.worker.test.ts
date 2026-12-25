import { listDurableObjectIds, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import { createApp } from "../../app.ts";
import { AuctionSubscribers } from "../../infrastructure/auction-room/auction-subscribers.ts";
import { createSignedInUser, createUser } from "../../test/support/auth.ts";
import { auctionFactory } from "../../test/support/factories.ts";
import { createOpenApiDocument } from "../openapi.ts";

/**
 * オークションの画面が、変更の配信へつなぐ経路を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
 */

const SAME_ORIGIN = { Origin: env.APP_ORIGIN, "Sec-Fetch-Site": "same-origin" };

async function createAuction() {
  const { id: sellerUserId } = await createUser();
  return auctionFactory.create({ sellerUserId });
}

/** ログイン中のブラウザの代わりに、WebSocketの接続を要求する。 */
async function connect(
  auctionId: string,
  headers: Record<string, string> = SAME_ORIGIN,
  user: { headers: Headers } = { headers: new Headers() },
) {
  return exports.default.fetch(
    new Request(`${env.APP_ORIGIN}/api/v1/auctions/${auctionId}/events`, {
      headers: { Upgrade: "websocket", ...Object.fromEntries(user.headers), ...headers },
    }),
  );
}

describe("GET /api/v1/auctions/{auctionId}/events", () => {
  it("ログイン中の画面をつなぎ、共通のヘッダーを付けた101を返して、変更を配信する", async () => {
    const { id: auctionId } = await createAuction();
    const response = await connect(auctionId, SAME_ORIGIN, await createSignedInUser());
    expect(response.status).toBe(101);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "cache-control": "no-store",
      "x-request-id": expect.stringMatching(/^req_/),
      "content-security-policy": expect.stringContaining("default-src 'none'"),
      "strict-transport-security": expect.any(String),
      "x-content-type-options": "nosniff",
    });

    const received: unknown[] = [];
    response.webSocket!.addEventListener("message", ({ data }) => {
      received.push(JSON.parse(String(data)));
    });
    response.webSocket!.accept();
    await runInDurableObject(env.AUCTION_ROOMS.getByName(auctionId), (_, state) =>
      new AuctionSubscribers(state).publish({
        auctionId,
        version: 2,
        occurredAt: new Date(),
        events: [{ eventType: "STATUS_CHANGED", status: "CANCELLED" }],
      }),
    );
    await expect.poll(() => received).toMatchObject([{ auctionId, version: 2 }]);
  });

  it("Fetch Metadataを送らないブラウザも、Originが同じならつなぐ", async () => {
    const { id: auctionId } = await createAuction();
    const user = await createSignedInUser();
    expect((await connect(auctionId, { Origin: env.APP_ORIGIN }, user)).status).toBe(101);
  });

  it.each<Record<string, string>>([
    { Origin: "https://example.com" },
    { Origin: "https://example.com", "Sec-Fetch-Site": "same-origin" },
    { Origin: "null" },
    {},
    { "Sec-Fetch-Site": "same-origin" },
    { Origin: env.APP_ORIGIN, "Sec-Fetch-Site": "cross-site" },
    { Origin: env.APP_ORIGIN, "Sec-Fetch-Site": "same-site" },
  ])("同一originと確かめられない要求 %j を、ログイン中でも403で拒否する", async (headers) => {
    const { id: auctionId } = await createAuction();
    const response = await connect(auctionId, headers, await createSignedInUser());
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "REQUEST_ORIGIN_REJECTED" });
  });

  it("ログインしていない要求を401で拒否する", async () => {
    const { id: auctionId } = await createAuction();
    const response = await connect(auctionId);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
  });

  it("退会済みの本人も、公開ページの閲覧としてつなぐ", async () => {
    const { id: auctionId } = await createAuction();
    const user = await createSignedInUser({ profileStatus: "CLOSED" });
    expect((await connect(auctionId, SAME_ORIGIN, user)).status).toBe(101);
  });

  it("存在しないオークションは、AuctionRoomを作らずに404を返す", async () => {
    const auctionId = nanoid();
    const response = await connect(auctionId, SAME_ORIGIN, await createSignedInUser());
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    const rooms = await listDurableObjectIds(env.AUCTION_ROOMS);
    expect(rooms.some((id) => id.equals(env.AUCTION_ROOMS.idFromName(auctionId)))).toBe(false);
  });

  it("WebSocketへの切り替えを求めない要求を400で拒否する", async () => {
    const { id: auctionId } = await createAuction();
    const user = await createSignedInUser();
    const response = await connect(auctionId, { ...SAME_ORIGIN, Upgrade: "" }, user);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "MALFORMED_REQUEST" });
  });

  it("OpenAPIの文書に含めない", async () => {
    const { paths } = await createOpenApiDocument(createApp());
    expect(Object.keys(paths)).not.toContain("/api/v1/auctions/{auctionId}/events");
  });
});
