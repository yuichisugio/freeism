import BigNumber from "bignumber.js";
import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import type { Settlement } from "../../../shared/contracts/settlements.ts";
import { auction } from "../../infrastructure/db/schema/auction.ts";
import { type settlement, tradeReview } from "../../infrastructure/db/schema/settlement.ts";
import { createSignedInUser } from "../../test/support/auth.ts";
import {
  auctionFactory,
  bidFactory,
  pointsConnectionFactory,
  settlementFactory,
} from "../../test/support/factories.ts";

/**
 * 精算の取得APIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#精算の画面とapi
 */

const db = drizzle(env.DB);

const DEBITED_AT = new Date("2026-12-01T00:00:00.000Z");

type Status = (typeof settlement.$inferSelect)["status"];
type User = Awaited<ReturnType<typeof createSignedInUser>>;

function query(settlementId: string, headers?: Headers) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Origin", env.APP_ORIGIN);
  requestHeaders.set("Content-Type", "application/json");
  return exports.default.fetch(
    new Request(`${env.APP_ORIGIN}/api/v1/settlements/${settlementId}`, {
      method: "QUERY",
      headers: requestHeaders,
      body: "{}",
    }),
  );
}

async function getSettlement(settlementId: string, { headers }: User) {
  const response = await query(settlementId, headers);
  expect(response.status).toBe(200);
  return (await response.json<{ data: Settlement }>()).data;
}

/**
 * 利用者ごとに見える内容を、表と比べられる形にする。
 * 取得できなければ`404`、取得できれば落札者の表示名と除かれた理由を返す。
 */
async function readVisibility(settlementId: string, users: Record<string, User>) {
  const entries = Object.entries(users).map(async ([role, { headers }]) => {
    const response = await query(settlementId, headers);
    if (response.status !== 200) return [role, response.status] as const;
    const { data } = await response.json<{ data: Settlement }>();
    return [role, [data.winners.map(({ name }) => name), data.myRejectionReason]] as const;
  });
  return Object.fromEntries(await Promise.all(entries));
}

/** 1個10ポイントを3対2で支払う例と同じ、価格刻みが0.0005になる出品を作る。 */
async function createAuction(seller: User) {
  const [publicCriterionId, privateCriterionId] = [nanoid(), nanoid()];
  const component = { minimumUnit: "0.0001", buyNowEnabled: true };
  const created = await auctionFactory.create({
    sellerUserId: seller.userId,
    title: "手作りの棚",
    quantity: 4,
    buyNowPriceTickCount: new BigNumber(20_000),
    pointPackageComponents: [
      {
        ...component,
        evaluationCriterionId: publicCriterionId,
        weight: 3,
        publicName: "貢献",
      },
      { ...component, evaluationCriterionId: privateCriterionId, weight: 2, publicName: null },
    ],
  });
  return { auctionId: created.id, publicCriterionId, privateCriterionId };
}

async function createPayer(name: string) {
  const user = await createSignedInUser({ name });
  const { id: pointsConnectionId } = await pointsConnectionFactory.create({ userId: user.userId });
  return { ...user, pointsConnectionId };
}

/**
 * 残高不足の1人を除いた後の、終了時の精算を作る。
 * 販売数量4のうち、成立した即時購入の1個を除いた3個を、落札者2人が受け取る。
 */
async function createClosingSettlement(status: Status) {
  const [seller, stranger] = await Promise.all([
    createSignedInUser({ name: "出品者" }),
    createSignedInUser(),
  ]);
  const [winner, lateWinner, loser, rejected, buyer] = await Promise.all(
    ["落札者", "後の落札者", "落選者", "除かれた人", "購入者"].map(createPayer),
  );
  const auctionTerms = await createAuction(seller);
  const { auctionId } = auctionTerms;
  const bids = [
    { payer: winner!, quantity: 2, tickCount: 20_000 },
    { payer: loser!, quantity: 1, tickCount: 20_000 },
    { payer: lateWinner!, quantity: 1, tickCount: 30_000 },
    { payer: rejected!, quantity: 1, tickCount: 60_000 },
    { payer: winner!, quantity: 2, tickCount: 100_000 },
  ];
  for (const [index, { payer, quantity, tickCount }] of bids.entries()) {
    await bidFactory.create({
      auctionId,
      pointsConnectionId: payer.pointsConnectionId,
      quantity,
      priceTickCount: new BigNumber(tickCount),
      reachedSequence: index + 1,
    });
  }
  await db.update(auction).set({ status: "CLOSING" }).where(eq(auction.id, auctionId));
  for (const buyNowStatus of ["SETTLED", "FAILED_RESTORED"] as const) {
    await settlementFactory.create({
      auctionId,
      pointsConnectionId: buyer!.pointsConnectionId,
      quantity: 1,
      status: buyNowStatus,
    });
  }
  const { id: settlementId } = await settlementFactory.create({
    auctionId,
    status,
    debitedAt: status === "SETTLED" ? DEBITED_AT : null,
    rejectedUsers: [{ userId: rejected!.userId, reason: "INSUFFICIENT_BALANCE" }],
  });
  return {
    ...auctionTerms,
    settlementId,
    users: {
      seller,
      winner: winner!,
      lateWinner: lateWinner!,
      loser: loser!,
      rejected: rejected!,
      buyer: buyer!,
      stranger,
    },
  };
}

/** 2個の即時購入の精算を作る。 */
async function createBuyNowSettlement(
  status: Status,
  rejectionReason?: "INSUFFICIENT_BALANCE" | "AUTHORIZATION_UNAVAILABLE",
) {
  const [seller, stranger] = await Promise.all([
    createSignedInUser({ name: "出品者" }),
    createSignedInUser(),
  ]);
  const [buyer, otherBuyer, bidder] = await Promise.all(
    ["購入者", "ほかの購入者", "入札者"].map(createPayer),
  );
  const auctionTerms = await createAuction(seller);
  const { auctionId } = auctionTerms;
  await bidFactory.create({ auctionId, pointsConnectionId: bidder!.pointsConnectionId });
  await settlementFactory.create({
    auctionId,
    pointsConnectionId: otherBuyer!.pointsConnectionId,
    quantity: 1,
    status: "SETTLED",
  });
  const { id: settlementId } = await settlementFactory.create({
    auctionId,
    pointsConnectionId: buyer!.pointsConnectionId,
    quantity: 2,
    status,
    debitedAt: status === "SETTLED" ? DEBITED_AT : null,
    rejectedUsers: rejectionReason ? [{ userId: buyer!.userId, reason: rejectionReason }] : [],
  });
  return {
    ...auctionTerms,
    settlementId,
    users: { seller, buyer: buyer!, otherBuyer: otherBuyer!, bidder: bidder!, stranger },
  };
}

// --------------------------------------------------

describe("getSettlement", () => {
  it.each<[Status, Record<string, unknown>]>([
    [
      "DEBITING",
      { seller: [[], null], winner: 404, lateWinner: 404, loser: 404, rejected: 404, buyer: 404 },
    ],
    [
      "SETTLED",
      {
        seller: [["落札者", "後の落札者"], null],
        winner: [["落札者"], null],
        lateWinner: [["後の落札者"], null],
        loser: 404,
        rejected: 404,
        buyer: 404,
      },
    ],
    [
      "SETTLEMENT_FAILED",
      {
        seller: [[], null],
        winner: [["落札者"], null],
        lateWinner: [["後の落札者"], null],
        loser: 404,
        rejected: 404,
        buyer: 404,
      },
    ],
  ])("終了時の精算が%sのとき、立場ごとに見てよい内容だけを返す", async (status, expected) => {
    const { settlementId, users } = await createClosingSettlement(status);
    expect(await readVisibility(settlementId, users)).toEqual({ ...expected, stranger: 404 });
  });

  it.each<[Status, Record<string, unknown>]>([
    ["DEBITING", { seller: [[], null], buyer: [[], null] }],
    ["SETTLED", { seller: [["購入者"], null], buyer: [["購入者"], null] }],
    ["SETTLEMENT_FAILED", { seller: [[], null], buyer: [["購入者"], null] }],
    ["FAILED_RESTORED", { seller: [[], null], buyer: [[], null] }],
  ])("即時購入の精算が%sのとき、立場ごとに見てよい内容だけを返す", async (status, expected) => {
    const { settlementId, users } = await createBuyNowSettlement(status);
    expect(await readVisibility(settlementId, users)).toEqual({
      ...expected,
      otherBuyer: 404,
      bidder: 404,
      stranger: 404,
    });
  });

  it.each(["INSUFFICIENT_BALANCE", "AUTHORIZATION_UNAVAILABLE"] as const)(
    "%sで不成立になった即時購入では、購入者本人だけに理由を返す",
    async (reason) => {
      const { settlementId, users } = await createBuyNowSettlement("FAILED_RESTORED", reason);
      expect(await readVisibility(settlementId, users)).toEqual({
        seller: [[], null],
        buyer: [[], reason],
        otherBuyer: 404,
        bidder: 404,
        stranger: 404,
      });
    },
  );

  it("確定した終了時の精算では、引き落としと同じ数量・価格・必要額を順位の順に返す", async () => {
    const { settlementId, auctionId, publicCriterionId, privateCriterionId, users } =
      await createClosingSettlement("SETTLED");
    expect(await getSettlement(settlementId, users.seller)).toEqual({
      settlementId,
      auctionId,
      auctionTitle: "手作りの棚",
      isBuyNow: false,
      status: "SETTLED",
      debitedAt: "2026-12-01T00:00:00.000Z",
      seller: { userId: users.seller.userId, name: "出品者" },
      winners: [
        {
          userId: users.winner.userId,
          name: "落札者",
          quantity: 2,
          unitPrice: "10",
          components: [
            { evaluationCriterionId: publicCriterionId, name: "貢献", requiredAmount: "12" },
            { evaluationCriterionId: privateCriterionId, name: null, requiredAmount: "8" },
          ],
          review: null,
          receivedReview: null,
        },
        {
          userId: users.lateWinner.userId,
          name: "後の落札者",
          quantity: 1,
          unitPrice: "10.0005",
          components: [
            { evaluationCriterionId: publicCriterionId, name: "貢献", requiredAmount: "6.0003" },
            { evaluationCriterionId: privateCriterionId, name: null, requiredAmount: "4.0002" },
          ],
          review: null,
          receivedReview: null,
        },
      ],
      myRejectionReason: null,
    });
  });

  it("失敗した即時購入の精算では、購入者に即決価格での必要額を返す", async () => {
    const { settlementId, publicCriterionId, privateCriterionId, users } =
      await createBuyNowSettlement("SETTLEMENT_FAILED");
    expect(await getSettlement(settlementId, users.buyer)).toMatchObject({
      isBuyNow: true,
      debitedAt: null,
      winners: [
        {
          userId: users.buyer.userId,
          quantity: 2,
          unitPrice: "10",
          components: [
            { evaluationCriterionId: publicCriterionId, name: "貢献", requiredAmount: "12" },
            { evaluationCriterionId: privateCriterionId, name: null, requiredAmount: "8" },
          ],
        },
      ],
    });
  });

  it("本人が付けた評価と相手から受けた評価を、閲覧者の立場に合わせて返す", async () => {
    const { settlementId, users } = await createClosingSettlement("SETTLED");
    const { seller, winner, lateWinner } = users;
    const saveReview = (
      winnerUserId: string,
      reviewerUserId: string,
      review: { rating: number; comment: string },
    ) =>
      db.insert(tradeReview).values({
        settlementId,
        winnerUserId,
        reviewerUserId,
        ...review,
        createdAt: DEBITED_AT,
        updatedAt: DEBITED_AT,
      });
    const [fromSeller, fromWinner, fromLateWinner] = [
      { rating: 5, comment: "丁寧でした" },
      { rating: 4, comment: "" },
      { rating: 1, comment: "届きません" },
    ];
    await saveReview(winner.userId, seller.userId, fromSeller!);
    await saveReview(winner.userId, winner.userId, fromWinner!);
    await saveReview(lateWinner.userId, lateWinner.userId, fromLateWinner!);

    const readReviews = async (viewer: User) =>
      (await getSettlement(settlementId, viewer)).winners.map(({ review, receivedReview }) => ({
        review,
        receivedReview,
      }));
    expect(await readReviews(seller)).toEqual([
      { review: fromSeller, receivedReview: fromWinner },
      { review: null, receivedReview: fromLateWinner },
    ]);
    expect(await readReviews(winner)).toEqual([{ review: fromWinner, receivedReview: fromSeller }]);
    expect(await readReviews(lateWinner)).toEqual([
      { review: fromLateWinner, receivedReview: null },
    ]);
  });

  it("落札者がいない精算では、出品者に引き落としのない確定を返す", async () => {
    const seller = await createSignedInUser();
    const { auctionId } = await createAuction(seller);
    const { id } = await settlementFactory.create({ auctionId, status: "SETTLED" });
    expect(await getSettlement(id, seller)).toMatchObject({
      status: "SETTLED",
      debitedAt: null,
      winners: [],
    });
  });

  it("存在しない精算では404、ログインしていなければ401を返す", async () => {
    const { headers } = await createSignedInUser();
    const missing = await query(nanoid(), headers);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    expect((await query(nanoid())).status).toBe(401);
  });
});
