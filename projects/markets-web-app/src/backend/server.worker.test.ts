import { createExecutionContext, createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import { auction } from "./infrastructure/db/schema/auction.ts";
import { session, verification } from "./infrastructure/db/schema/auth.ts";
import { idempotencyResult } from "./infrastructure/db/schema/idempotency-result.ts";
import worker from "./server.ts";
import { createUser } from "./test/support/auth.ts";
import { auctionFactory } from "./test/support/factories.ts";

/**
 * Workerの入口から、画面・静的ファイルのBASIC認証と、Cron Triggersによる取りこぼした開始の回収・期限の切れた行の削除を確かめる。
 * @see ../../docs/specification/v0.2.1/details/all.ja.md#テスト環境の認証とprプレビュー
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

// --------------------------------------------------

describe("画面・静的ファイルのBASIC認証", () => {
  const PAGE = "<h1>画面</h1>";
  const CREDENTIALS = { BASIC_AUTH_USERNAME: "reviewer", BASIC_AUTH_PASSWORD: "test-password" };

  /** 静的ファイルを持つWorkerへ、変数を替えて要求を送る。 */
  async function request(path: string, overrides: object, headers?: HeadersInit) {
    return worker.fetch(
      new Request(`${env.APP_ORIGIN}${path}`, { headers }) as Parameters<typeof worker.fetch>[0],
      { ...env, ASSETS: { ...env.ASSETS, fetch: async () => new Response(PAGE) }, ...overrides },
      createExecutionContext(),
    );
  }

  function basic(username: string, password: string) {
    return { Authorization: `Basic ${btoa(`${username}:${password}`)}` };
  }

  it.each([
    ["資格情報がない", undefined],
    ["パスワードが違う", basic("reviewer", "wrong")],
    ["ユーザー名が違う", basic("wrong", "test-password")],
  ])("stagingで%s要求には、401と認証の要求を返す", async (_, headers) => {
    for (const path of ["/", "/terms", "/assets/index.js"]) {
      const response = await request(path, { APP_ENV: "staging", ...CREDENTIALS }, headers);
      expect(response.status).toBe(401);
      expect(response.headers.get("WWW-Authenticate")).toMatch(/^Basic /);
      expect(await response.text()).not.toContain(PAGE);
    }
  });

  it("stagingで資格情報が正しければ、画面を返す", async () => {
    const response = await request(
      "/",
      { APP_ENV: "staging", ...CREDENTIALS },
      basic("reviewer", "test-password"),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(PAGE);
  });

  it("APIは、BASIC認証の対象にしない", async () => {
    const response = await request("/api/auth/get-session", {
      APP_ENV: "staging",
      ...CREDENTIALS,
    });
    expect(response.status).toBe(200);
  });

  it.each([
    ["secretのないstaging", { APP_ENV: "staging" }],
    ["本番", { APP_ENV: "production", ...CREDENTIALS }],
  ])("%sでは、認証を求めずに画面を返す", async (_, overrides) => {
    expect((await request("/", overrides)).status).toBe(200);
  });
});
