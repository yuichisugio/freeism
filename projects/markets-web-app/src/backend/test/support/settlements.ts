import BigNumber from "bignumber.js";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";

import { auction } from "../../infrastructure/db/schema/auction.ts";
import type { settlement } from "../../infrastructure/db/schema/settlement.ts";
import { createSignedInUser } from "./auth.ts";
import {
  auctionFactory,
  bidFactory,
  pointsConnectionFactory,
  settlementFactory,
} from "./factories.ts";

const db = drizzle(env.DB);

/** 確定した精算の、引き落としの日時。 */
export const DEBITED_AT = new Date("2026-12-01T00:00:00.000Z");

export type SettlementStatus = (typeof settlement.$inferSelect)["status"];
export type SignedInUser = Awaited<ReturnType<typeof createSignedInUser>>;

/** 1個10ポイントを3対2で支払う例と同じ、価格刻みが0.0005になる出品を作る。 */
export async function createPricedAuction(seller: SignedInUser) {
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

/** 支払名義の連携を持つ、ログイン済みの利用者を作る。 */
export async function createPayer(name: string) {
  const user = await createSignedInUser({ name });
  const { id: pointsConnectionId } = await pointsConnectionFactory.create({ userId: user.userId });
  return { ...user, pointsConnectionId };
}

/**
 * 残高不足の1人を除いた後の、終了時の精算を作る。
 * 販売数量4のうち、成立した即時購入の1個を除いた3個を、落札者2人が受け取る。
 */
export async function createClosingSettlement(status: SettlementStatus) {
  const [seller, stranger] = await Promise.all([
    createSignedInUser({ name: "出品者" }),
    createSignedInUser(),
  ]);
  const [winner, lateWinner, loser, rejected, buyer] = await Promise.all(
    ["落札者", "後の落札者", "落選者", "除かれた人", "購入者"].map(createPayer),
  );
  const auctionTerms = await createPricedAuction(seller);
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
export async function createBuyNowSettlement(
  status: SettlementStatus,
  rejectionReason?: "INSUFFICIENT_BALANCE" | "AUTHORIZATION_UNAVAILABLE",
) {
  const [seller, stranger] = await Promise.all([
    createSignedInUser({ name: "出品者" }),
    createSignedInUser(),
  ]);
  const [buyer, otherBuyer, bidder] = await Promise.all(
    ["購入者", "ほかの購入者", "入札者"].map(createPayer),
  );
  const auctionTerms = await createPricedAuction(seller);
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
