import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { expect, it } from "vite-plus/test";

import { createUser } from "../../../test/support/auth.ts";
import { session, verification } from "../schema/auth.ts";
import { idempotencyResult } from "../schema/idempotency-result.ts";
import { D1ExpiredRecordRepository } from "./expired-record-repository.ts";

/**
 * 期限の切れた行の、1回の削除で消す範囲を確かめる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */

const db = drizzle(env.DB);
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

it("期限の古い順に、上限の件数だけを消し、消した件数を返す", async () => {
  const { id: userId } = await createUser();
  const now = new Date();
  const minutesSinceExpiry = { newest: 1, oldest: 3, middle: 2 };
  for (const [id, minutes] of Object.entries(minutesSinceExpiry)) {
    const expiresAt = new Date(now.getTime() - minutes * MINUTE_MS);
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
  const expiredRecords = new D1ExpiredRecordRepository(db);

  expect(await expiredRecords.deleteSessions(now, 2)).toBe(2);
  expect(await expiredRecords.deleteVerifications(now, 2)).toBe(2);
  expect(await expiredRecords.deleteIdempotencyResults(now, 2)).toBe(2);

  expect(await db.select({ id: session.id }).from(session)).toEqual([{ id: "newest" }]);
  expect(await db.select({ id: verification.id }).from(verification)).toEqual([{ id: "newest" }]);
  expect(
    await db.select({ key: idempotencyResult.idempotencyKey }).from(idempotencyResult),
  ).toEqual([{ key: "newest" }]);
});
