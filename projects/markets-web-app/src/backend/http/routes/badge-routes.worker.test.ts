import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import type { Badge } from "../../../shared/contracts/badges.ts";
import { createApp } from "../../app.ts";
import { account, user } from "../../infrastructure/db/schema/auth.ts";
import { settlementFactory } from "../../test/support/factories.ts";
import { createBuyNowSettlement, createClosingSettlement } from "../../test/support/settlements.ts";
import type { VerifiedAccount } from "../../usecases/ports/accounts-gateway.ts";
import type { AppEnv } from "../app-env.ts";
import { createOpenApiDocument } from "../openapi.ts";
import { badgeRoutes } from "./badge-routes.ts";

/**
 * Shields.ioへ返す、落札のバッジのAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開api--shieldsioのバッジ
 */

const db = drizzle(env.DB);

const NOT_WON = {
  schemaVersion: 1,
  label: "Freeism Markets 落札",
  message: "落札の記録なし",
  isError: true,
};

function toUrl(auctionId: string, winnerUserId: string) {
  return `${env.APP_ORIGIN}/api/v1/auctions/${auctionId}/winners/${winnerUserId}/badge`;
}

async function getBadge(auctionId: string, winnerUserId: string) {
  const response = await exports.default.fetch(new Request(toUrl(auctionId, winnerUserId)));
  expect(response.status).toBe(200);
  return response.json<Badge>();
}

/** 取得した外部アカウントを持つ、Accounts連携を作る。 */
async function linkAccounts(userId: string, verifiedAccounts: Partial<VerifiedAccount>[] | null) {
  await db.insert(account).values({
    id: nanoid(),
    accountId: nanoid(),
    providerId: "accounts",
    userId,
    verifiedAccounts: verifiedAccounts && JSON.stringify(verifiedAccounts),
    updatedAt: new Date(),
  });
}

/** 本人が登録した、外部サービスのアカウント名を保存する。 */
async function declareAccounts(userId: string, externalAccounts: object[]) {
  await db
    .update(user)
    .set({ externalAccounts: JSON.stringify(externalAccounts) })
    .where(eq(user.id, userId));
}

describe("getBadge", () => {
  it("落札の記録を、Shields.ioのエンドポイントバッジの形式で返す", async () => {
    const { auctionId, users } = await createClosingSettlement("SETTLED");
    expect(await getBadge(auctionId, users.winner.userId)).toEqual({
      schemaVersion: 1,
      label: "Freeism Markets 落札",
      message: `手作りの棚 / 2026-12-01 00:00 UTC / ${auctionId} / 出品者 出品者 / 落札者 落札者`,
      isError: false,
      cacheSeconds: 86_400,
    });
  });

  it("Accountsで確認したGitHubの名前を、名前のないアカウントを除いてすべて並べる", async () => {
    const { auctionId, users } = await createBuyNowSettlement("SETTLED");
    const { userId } = users.buyer;
    await linkAccounts(userId, null);
    await linkAccounts(userId, [
      { service: "github", accountName: "first-user" },
      { service: "github", accountName: null, url: "https://github.com/unknown" },
      { service: "x", accountName: "not-github" },
      { service: null, accountName: null, url: "https://example.com" },
    ]);
    await linkAccounts(userId, [{ service: "github", accountName: "second-user" }]);
    await declareAccounts(userId, [{ service: "GitHub", accountName: "declared-user" }]);

    const names = (await getBadge(auctionId, userId)).message.split(" / ")[0]!.split("、");
    expect(names.toSorted()).toEqual(["first-user", "second-user"]);
  });

  it("確認した名前がなければ、本人が登録したGitHubの名前に「本人の申告」を付ける", async () => {
    const { auctionId, users } = await createBuyNowSettlement("SETTLED");
    const { userId } = users.buyer;
    await linkAccounts(userId, [{ service: "github", accountName: null }]);
    await declareAccounts(userId, [
      { service: "メルカリ", accountName: "not-github" },
      { service: "github", accountName: "declared-user" },
    ]);
    const { message } = await getBadge(auctionId, userId);
    expect(message.split(" / ").slice(0, 2)).toEqual(["declared-user（本人の申告）", "手作りの棚"]);
  });

  it("同じオークションで複数回落札した場合は、落札日時が最も新しいものを返す", async () => {
    const { auctionId, users } = await createClosingSettlement("SETTLED");
    const { userId, pointsConnectionId } = users.winner;
    const buyNow = (debitedAt: string) =>
      settlementFactory.create({
        auctionId,
        pointsConnectionId,
        quantity: 1,
        status: "SETTLED",
        debitedAt: new Date(debitedAt),
      });
    const readDebitedAt = async () => (await getBadge(auctionId, userId)).message.split(" / ")[1];

    await buyNow("2026-11-30T23:59:00.000Z");
    expect(await readDebitedAt()).toBe("2026-12-01 00:00 UTC");
    await buyNow("2026-12-01T09:08:07.000Z");
    expect(await readDebitedAt()).toBe("2026-12-01 09:08 UTC");
  });

  it("落札していない利用者と、存在しないオークションでは、記録がないことを返す", async () => {
    const { auctionId, users } = await createClosingSettlement("SETTLED");
    for (const { userId } of [users.loser, users.rejected, users.seller, users.stranger]) {
      expect(await getBadge(auctionId, userId)).toEqual(NOT_WON);
    }
    expect(await getBadge(nanoid(), users.winner.userId)).toEqual(NOT_WON);
  });

  it.each(["DEBITING", "SETTLEMENT_FAILED", "FAILED_RESTORED"] as const)(
    "%sの即時購入では、記録がないことを返す",
    async (status) => {
      const { auctionId, users } = await createBuyNowSettlement(status);
      expect(await getBadge(auctionId, users.buyer.userId)).toEqual(NOT_WON);
    },
  );

  it("共通枠の上限を超えていても返す", async () => {
    const response = await createApp().request(toUrl(nanoid(), nanoid()), undefined, {
      ...env,
      RATE_LIMITER: { limit: async () => ({ success: false }) },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(NOT_WON);
  });

  it("対応しないメソッドは、使えるメソッドを付けた405で拒否する", async () => {
    const response = await exports.default.fetch(
      new Request(toUrl(nanoid(), nanoid()), {
        method: "DELETE",
        headers: { Origin: env.APP_ORIGIN },
      }),
    );
    expect(response.status).toBe(405);
    expect(response.headers.get("Allow")).toBe("GET, HEAD");
  });

  it("OpenAPIの文書に、認証が要らないことと、包まない本文を出す", async () => {
    const document = await createOpenApiDocument(new Hono<AppEnv>().route("/", badgeRoutes));
    const { get } = document.paths["/auctions/{auctionId}/winners/{winnerUserId}/badge"]!;
    expect(get).toMatchObject({ operationId: "getBadge", security: [] });
    expect(get!.responses!["200"]).toHaveProperty([
      "content",
      "application/json",
      "schema",
      "properties",
      "schemaVersion",
    ]);
  });
});
