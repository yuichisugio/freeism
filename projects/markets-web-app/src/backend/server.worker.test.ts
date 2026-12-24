import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { expect, it } from "vite-plus/test";

import { auction } from "./infrastructure/db/schema/auction.ts";
import { session, verification } from "./infrastructure/db/schema/auth.ts";
import { idempotencyResult } from "./infrastructure/db/schema/idempotency-result.ts";
import worker from "./server.ts";
import { createUser } from "./test/support/auth.ts";
import { auctionFactory } from "./test/support/factories.ts";

/**
 * Cron Triggersの入口から、取りこぼした開始の回収と、期限の切れた行の削除を確かめる。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */

const db = drizzle(env.DB);
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

it("開始時刻を過ぎても始まっていないオークションを始める", async () => {
  const { id: sellerUserId } = await createUser();
  const { id } = await auctionFactory.create({ sellerUserId, status: "SCHEDULED" });

  await worker.scheduled(createScheduledController(), env);

  await expect
    .poll(() => db.select({ status: auction.status }).from(auction).where(eq(auction.id, id)))
    .toEqual([{ status: "OPEN" }]);
});

it("期限の切れた操作の結果・検証値・セッションを消し、有効な行を残す", async () => {
  const { id: userId } = await createUser();
  const now = Date.now();
  const expiries = {
    expired: new Date(now - MINUTE_MS),
    valid: new Date(now + MINUTE_MS),
  };
  for (const [id, expiresAt] of Object.entries(expiries)) {
    await db.insert(session).values({ id, token: nanoid(), userId, expiresAt });
    await db.insert(verification).values({ id, identifier: id, value: "value", expiresAt });
    await db.insert(idempotencyResult).values({
      actorUserId: userId,
      operation: "BID_PLACE",
      idempotencyKey: id,
      payloadHash: "hash",
      responseStatus: 200,
      responseBody: "{}",
      createdAt: new Date(expiresAt.getTime() - DAY_MS),
    });
  }

  await worker.scheduled(createScheduledController(), env);

  expect(await db.select({ id: session.id }).from(session)).toEqual([{ id: "valid" }]);
  expect(await db.select({ id: verification.id }).from(verification)).toEqual([{ id: "valid" }]);
  expect(
    await db.select({ key: idempotencyResult.idempotencyKey }).from(idempotencyResult),
  ).toEqual([{ key: "valid" }]);
});
