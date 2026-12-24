import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import type { ReceivedReview, UserProfile } from "../../../shared/contracts/users.ts";
import { auction } from "../../infrastructure/db/schema/auction.ts";
import { user } from "../../infrastructure/db/schema/auth.ts";
import { type settlement, tradeReview } from "../../infrastructure/db/schema/settlement.ts";
import { createSignedInUser, createUser, signIn } from "../../test/support/auth.ts";
import {
  auctionFactory,
  bidFactory,
  pointsConnectionFactory,
  settlementFactory,
} from "../../test/support/factories.ts";

/**
 * 公開プロフィールと受けた評価のAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#プロフィールのapi
 */

const db = drizzle(env.DB);

function send(
  method: "QUERY" | "PATCH",
  path: string,
  { headers, body = {} }: { headers?: Headers; body?: object } = {},
) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Origin", env.APP_ORIGIN);
  requestHeaders.set("Content-Type", "application/json");
  return exports.default.fetch(
    new Request(`${env.APP_ORIGIN}/api/v1/users/${path}`, {
      method,
      headers: requestHeaders,
      body: JSON.stringify(body),
    }),
  );
}

async function getProfile(userId: string): Promise<UserProfile> {
  const response = await send("QUERY", userId);
  expect(response.status).toBe(200);
  return (await response.json<{ data: UserProfile }>()).data;
}

async function listReviews(userId: string, page?: number) {
  const response = await send("QUERY", `${userId}/reviews`, { body: { page } });
  expect(response.status).toBe(200);
  return response.json<{ data: ReceivedReview[]; meta: Record<string, unknown> }>();
}

/** 出品者と落札者の取引を1件作り、評価を付ける関数を返す。 */
async function createTrade({
  sellerUserId,
  winnerUserId,
  title,
}: {
  sellerUserId: string;
  winnerUserId: string;
  title?: string;
}) {
  const { id: auctionId } = await auctionFactory.create({
    sellerUserId,
    status: "CLOSING",
    ...(title && { title }),
  });
  const { id: settlementId } = await settlementFactory.create({
    auctionId,
    status: "SETTLED",
    debitedAt: new Date(),
  });
  const review = async (reviewerUserId: string, rating: number, updatedAt = new Date()) => {
    await db.insert(tradeReview).values({
      settlementId,
      winnerUserId,
      reviewerUserId,
      rating,
      comment: `星${rating}`,
      createdAt: updatedAt,
      updatedAt,
    });
  };
  return {
    auctionId,
    reviewAsSeller: (rating: number, updatedAt?: Date) => review(sellerUserId, rating, updatedAt),
    reviewAsWinner: (rating: number, updatedAt?: Date) => review(winnerUserId, rating, updatedAt),
  };
}

/** 本人が2回入札して終わったオークションに、終了時の精算を作る。 */
async function createClosedAuction(
  { userId, pointsConnectionId }: { userId: string; pointsConnectionId: string },
  reason: "INSUFFICIENT_BALANCE" | "AUTHORIZATION_UNAVAILABLE",
  overrides: Partial<typeof settlement.$inferInsert> = {},
) {
  const { id: sellerUserId } = await createUser();
  const { id: auctionId } = await auctionFactory.create({ sellerUserId });
  await bidFactory.create({ auctionId, pointsConnectionId, reachedSequence: 1 });
  await bidFactory.create({ auctionId, pointsConnectionId, reachedSequence: 2 });
  await db.update(auction).set({ status: "CLOSING" }).where(eq(auction.id, auctionId));
  await settlementFactory.create({
    auctionId,
    status: "SETTLED",
    rejectedUsers: [
      { userId: nanoid(), reason: "INSUFFICIENT_BALANCE" },
      { userId, reason },
    ],
    ...overrides,
  });
}

describe("getUser", () => {
  it("ログインしていなくても、評価も連携もない利用者のプロフィールを返す", async () => {
    const { id: userId } = await createUser({ name: "利用者" });

    expect(await getProfile(userId)).toEqual({
      userId,
      name: "利用者",
      averageRating: null,
      reviewCount: 0,
      blackCount: 0,
      verifiedAccounts: [],
      externalAccounts: [],
    });
  });

  it("出品者と落札者として受けた評価だけを合わせて、平均と件数を求める", async () => {
    const [me, other] = await Promise.all([createUser(), createUser()]);
    const sold = await createTrade({ sellerUserId: me.id, winnerUserId: other.id });
    const won = await createTrade({ sellerUserId: other.id, winnerUserId: me.id });
    const wonAgain = await createTrade({ sellerUserId: other.id, winnerUserId: me.id });
    await sold.reviewAsWinner(5);
    await won.reviewAsSeller(4);
    await wonAgain.reviewAsSeller(4);
    // 自分が付けた評価は含めない。
    await sold.reviewAsSeller(1);
    await won.reviewAsWinner(1);

    expect(await getProfile(me.id)).toMatchObject({ averageRating: 4.3, reviewCount: 3 });
    expect(await getProfile(other.id)).toMatchObject({ averageRating: 1, reviewCount: 2 });
  });

  it("終了時の精算で残高が足りなかったオークションだけを、1件ずつ数える", async () => {
    const { id: userId } = await createUser();
    const { id: pointsConnectionId } = await pointsConnectionFactory.create({ userId });
    const bidder = { userId, pointsConnectionId };
    await createClosedAuction(bidder, "INSUFFICIENT_BALANCE");
    await createClosedAuction(bidder, "INSUFFICIENT_BALANCE", { status: "SETTLEMENT_FAILED" });
    await createClosedAuction(bidder, "AUTHORIZATION_UNAVAILABLE");
    // 即時購入の残高不足は数えない。
    await createClosedAuction(bidder, "INSUFFICIENT_BALANCE", {
      status: "FAILED_RESTORED",
      pointsConnectionId,
      quantity: 1,
    });

    expect(await getProfile(userId)).toMatchObject({ blackCount: 2 });
  });

  it("すべてのAccounts連携の外部アカウントと、本人の申告を返す", async () => {
    const declared = [{ service: "GitHub", accountName: "declared" }];
    const { id: userId } = await createUser({ externalAccounts: JSON.stringify(declared) });
    const verified = ["first", "second"].map((accountName) => ({
      service: "github",
      accountName,
      url: null,
      verifiedAt: "2026-08-01T00:00:00.000Z",
    }));
    for (const [index, verifiedAccounts] of [[verified[0]], null, [verified[1]]].entries()) {
      await pointsConnectionFactory.create({
        userId,
        providerId: "accounts",
        verifiedAccounts: verifiedAccounts && JSON.stringify(verifiedAccounts),
        createdAt: new Date(index),
      });
    }

    expect(await getProfile(userId)).toMatchObject({
      verifiedAccounts: verified,
      externalAccounts: declared,
    });
  });

  it.each(["", "/reviews"])("退会済みと存在しない利用者の%sには、404を返す", async (path) => {
    const { id: closedUserId } = await createUser({ profileStatus: "CLOSED" });
    for (const userId of [closedUserId, nanoid()]) {
      const response = await send("QUERY", `${userId}${path}`);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    }
  });
});

describe("listReviews", () => {
  it("出品者と落札者として受けた評価を、更新の新しい順に返す", async () => {
    const [me, other] = await Promise.all([createUser(), createUser({ name: "評価した人" })]);
    const sold = await createTrade({ sellerUserId: me.id, winnerUserId: other.id, title: "出品" });
    const won = await createTrade({ sellerUserId: other.id, winnerUserId: me.id, title: "落札" });
    await won.reviewAsSeller(4, new Date("2026-08-02T00:00:00Z"));
    await sold.reviewAsWinner(5, new Date("2026-08-01T00:00:00Z"));
    await sold.reviewAsSeller(1);

    const { data } = await listReviews(me.id);

    const reviewer = { userId: other.id, name: "評価した人" };
    expect(data).toEqual([
      {
        reviewer,
        auctionId: won.auctionId,
        auctionTitle: "落札",
        rating: 4,
        comment: "星4",
        updatedAt: "2026-08-02T00:00:00.000Z",
      },
      {
        reviewer,
        auctionId: sold.auctionId,
        auctionTitle: "出品",
        rating: 5,
        comment: "星5",
        updatedAt: "2026-08-01T00:00:00.000Z",
      },
    ]);
  });

  it("20件ずつ返す", async () => {
    const [me, other] = await Promise.all([createUser(), createUser()]);
    for (let index = 0; index < 21; index += 1) {
      const trade = await createTrade({ sellerUserId: me.id, winnerUserId: other.id });
      await trade.reviewAsWinner(5);
    }

    const [first, second] = [await listReviews(me.id), await listReviews(me.id, 2)];

    expect(first.data).toHaveLength(20);
    expect(first.meta).toMatchObject({ page: 1, pageSize: 20, hasPrevious: false, hasNext: true });
    expect(second.data).toHaveLength(1);
    expect(second.meta).toMatchObject({ page: 2, hasPrevious: true, hasNext: false });
  });
});

describe("updateUser", () => {
  const externalAccounts = [{ service: "GitHub", accountName: "example" }];

  it("送った項目だけを上書きし、保存後のプロフィールを返す", async () => {
    const { userId, headers } = await createSignedInUser({ name: "前の名前" });

    const accountsOnly = await send("PATCH", userId, { headers, body: { externalAccounts } });
    expect(accountsOnly.status).toBe(200);
    expect(await accountsOnly.json()).toMatchObject({
      data: { userId, name: "前の名前", externalAccounts },
    });

    await send("PATCH", userId, { headers, body: { name: "新しい名前" } });
    expect(await getProfile(userId)).toMatchObject({ name: "新しい名前", externalAccounts });

    const empty = await send("PATCH", userId, { headers });
    expect(empty.status).toBe(200);
    expect(await empty.json()).toMatchObject({ data: { name: "新しい名前", externalAccounts } });

    await send("PATCH", userId, { headers, body: { externalAccounts: [] } });
    expect(await getProfile(userId)).toMatchObject({ name: "新しい名前", externalAccounts: [] });
  });

  it("本人以外のプロフィールは、403で拒否して変えない", async () => {
    const [{ headers }, target] = await Promise.all([
      createSignedInUser({ role: "appAdmin" }),
      createUser({ name: "ほかの人" }),
    ]);

    const response = await send("PATCH", target.id, { headers, body: { name: "書き換え" } });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(await getProfile(target.id)).toMatchObject({ name: "ほかの人" });
  });

  it("未ログインには401、退会済みの本人には403 ACCOUNT_CLOSEDを返す", async () => {
    const { userId, headers } = await createSignedInUser({ profileStatus: "CLOSED" });
    const body = { name: "書き換え" };

    expect((await send("PATCH", userId, { body })).status).toBe(401);
    const response = await send("PATCH", userId, { headers, body });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
  });

  it("入力の誤りを、項目ごとに422で返す", async () => {
    const { id: userId } = await createUser({ name: "前の名前" });
    const account = externalAccounts[0]!;

    const response = await send("PATCH", userId, {
      headers: await signIn(userId),
      body: { name: "", externalAccounts: [account, { ...account, service: "github" }] },
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      errors: [
        { field: "name", code: "INVALID_LENGTH" },
        { field: "externalAccounts.1", code: "DUPLICATED" },
      ],
    });
    const [saved] = await db.select().from(user).where(eq(user.id, userId));
    expect(saved).toMatchObject({ name: "前の名前" });
  });
});
