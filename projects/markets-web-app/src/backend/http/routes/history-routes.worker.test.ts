import BigNumber from "bignumber.js";
import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vite-plus/test";

import type { AuctionSummary, BidAuction } from "../../../shared/contracts/auctions.ts";
import type { PageResponse } from "../../../shared/contracts/responses.ts";
import type { SettlementSummary } from "../../../shared/contracts/settlements.ts";
import { user } from "../../infrastructure/db/schema/auth.ts";
import { createSignedInUser, createUser } from "../../test/support/auth.ts";
import {
  auctionFactory,
  bidFactory,
  pointsConnectionFactory,
  settlementFactory,
} from "../../test/support/factories.ts";
import {
  createBuyNowSettlement,
  createClosingSettlement,
  createPayer,
  createPricedAuction,
  type SettlementStatus,
  type SignedInUser,
} from "../../test/support/settlements.ts";

/**
 * 出品・入札・決済の履歴のAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#履歴
 */

const db = drizzle(env.DB);

function query(path: string, body: object = {}, headers?: Headers) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Origin", env.APP_ORIGIN);
  requestHeaders.set("Content-Type", "application/json");
  return exports.default.fetch(
    new Request(`${env.APP_ORIGIN}/api/v1/me/${path}`, {
      method: "QUERY",
      headers: requestHeaders,
      body: JSON.stringify(body),
    }),
  );
}

async function list<Item>(path: string, { headers }: SignedInUser, page?: number) {
  const response = await query(path, { page }, headers);
  expect(response.status).toBe(200);
  return response.json<PageResponse<Item>>();
}

/** 指定した時間だけ新しい日時を作る。 */
function hoursLater(hours: number) {
  return new Date(Date.UTC(2026, 10, 1, hours));
}

/** 21件の履歴を、20件と1件のページに分けて新しい順に返すことを確かめる。 */
async function expectTwoPages<Item>(
  path: string,
  viewer: SignedInUser,
  { newestFirstIds, getId }: { newestFirstIds: string[]; getId: (item: Item) => string },
) {
  const [first, second] = [await list<Item>(path, viewer), await list<Item>(path, viewer, 2)];
  expect([...first.data, ...second.data].map(getId)).toEqual(newestFirstIds);
  expect(first.meta).toMatchObject({ page: 1, pageSize: 20, hasPrevious: false, hasNext: true });
  expect(second.meta).toMatchObject({ page: 2, pageSize: 20, hasPrevious: true, hasNext: false });
}

it.each(["auctions", "bid-auctions", "settlements"])(
  "%sの履歴は、利用中の本人の認証とページ番号を確かめ、該当がなければ空の配列を返す",
  async (path) => {
    const viewer = await createSignedInUser();
    expect((await list(path, viewer)).data).toEqual([]);
    expect((await query(path, { page: 0 }, viewer.headers)).status).toBe(422);
    expect((await query(path)).status).toBe(401);
    const closed = await createSignedInUser({ profileStatus: "CLOSED" });
    expect((await query(path, {}, closed.headers)).status).toBe(403);
  },
);

// --------------------------------------------------

describe("listCreatedAuctions", () => {
  it("本人が出品したオークションを、状態によらず一覧の要素で返す", async () => {
    const seller = await createSignedInUser({ name: "出品者" });
    const { id: otherUserId } = await createUser();
    await auctionFactory.create({ sellerUserId: otherUserId });
    const cancelled = await auctionFactory.create({
      sellerUserId: seller.userId,
      status: "CANCELLED",
      createdAt: hoursLater(0),
    });
    const open = await auctionFactory.create({
      sellerUserId: seller.userId,
      title: "手作りの棚",
      createdAt: hoursLater(1),
    });

    const { data } = await list<AuctionSummary>("auctions", seller);

    const [component] = open.pointPackageComponents;
    expect(data).toEqual([
      {
        auctionId: open.id,
        title: "手作りの棚",
        descriptionSummary: null,
        seller: { userId: seller.userId, name: "出品者" },
        status: "OPEN",
        startsAt: open.startsAt.toISOString(),
        endsAt: open.endsAt.toISOString(),
        quantity: 1,
        components: [
          {
            evaluationCriterionId: component!.evaluationCriterionId,
            name: component!.publicName,
            weight: 1,
          },
        ],
        currentPrice: "0",
        hasBuyNowPrice: false,
        isWatched: false,
      },
      expect.objectContaining({ auctionId: cancelled.id, status: "CANCELLED" }),
    ]);
  });

  it("作成日時の新しい順に20件ずつ返す", async () => {
    const seller = await createSignedInUser();
    const auctions = await Promise.all(
      Array.from({ length: 21 }, (_, index) =>
        auctionFactory.create({ sellerUserId: seller.userId, createdAt: hoursLater(index) }),
      ),
    );
    await expectTwoPages<AuctionSummary>("auctions", seller, {
      newestFirstIds: auctions.map(({ id }) => id).toReversed(),
      getId: ({ auctionId }) => auctionId,
    });
  });
});

// --------------------------------------------------

describe("listBidAuctions", () => {
  it("入札したオークションを1件ずつ、本人の現在の入札を加えて返す", async () => {
    const [seller, bidder, other] = await Promise.all([
      createSignedInUser({ name: "出品者" }),
      createPayer("入札者"),
      createPayer("ほかの入札者"),
    ]);
    // 価格刻みは0.0005のため、20,001個分は10.0005になる。
    const { auctionId } = await createPricedAuction(seller);
    const bids = [
      { payer: bidder, quantity: 1, tickCount: 20_000 },
      { payer: bidder, quantity: 3, tickCount: 20_001 },
      { payer: other, quantity: 4, tickCount: 90_000 },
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

    const { data } = await list<BidAuction>("bid-auctions", bidder);

    // 一覧の要素は、出品履歴と同じ形で返す。
    const { data: created } = await list<AuctionSummary>("auctions", seller);
    expect(data).toEqual([{ ...created[0]!, myBid: { price: "10.0005", quantity: 3 } }]);
  });

  it("即時購入だけをしたオークションを含めない", async () => {
    const { users } = await createBuyNowSettlement("SETTLED");
    expect((await list<BidAuction>("bid-auctions", users.buyer)).data).toEqual([]);
    expect((await list<BidAuction>("bid-auctions", users.bidder)).data).toHaveLength(1);
  });

  it("どの支払名義で入札したオークションも、本人の最新の入札日時の新しい順に20件ずつ返す", async () => {
    const [bidder, seller] = await Promise.all([createPayer("入札者"), createUser()]);
    const { id: secondConnectionId } = await pointsConnectionFactory.create({
      userId: bidder.userId,
    });
    const auctions = await Promise.all(
      Array.from({ length: 21 }, () => auctionFactory.create({ sellerUserId: seller.id })),
    );
    const placeBid = (index: number, reachedSequence: number, bidAt: Date) =>
      bidFactory.create({
        auctionId: auctions[index]!.id,
        pointsConnectionId: index % 2 ? secondConnectionId : bidder.pointsConnectionId,
        reachedSequence,
        bidAt,
      });
    // 保存した順ではなく入札日時で並ぶことを確かめるため、新しい日時から保存する。
    for (const index of auctions.keys()) await placeBid(index, 1, hoursLater(20 - index));
    // 一番古い入札のオークションへ、最後に再入札する。
    await placeBid(20, 2, hoursLater(30));

    const auctionIds = auctions.map(({ id }) => id);
    await expectTwoPages<BidAuction>("bid-auctions", bidder, {
      newestFirstIds: [auctionIds[20]!, ...auctionIds.slice(0, 20)],
      getId: ({ auctionId }) => auctionId,
    });
  });
});

// --------------------------------------------------

describe("listSettlements", () => {
  /**
   * 指定した精算の、利用者ごとに見える内容を、表と比べられる形にする。
   * 落札したか・落札者の表示名・除かれた理由・精算の画面を開けるかの順に並べ、一覧になければ`null`とする。
   */
  async function readRows(settlementId: string, users: Record<string, SignedInUser>) {
    const entries = Object.entries(users).map(async ([role, viewer]) => {
      const { data } = await list<SettlementSummary>("settlements", viewer);
      const row = data.find((item) => item.settlementId === settlementId);
      if (!row) return [role, null] as const;
      const { isWinner, winners, myRejectionReason, canViewSettlement } = row;
      const names = winners.map(({ name }) => name);
      return [role, [isWinner, names, myRejectionReason, canViewSettlement]] as const;
    });
    return Object.fromEntries(await Promise.all(entries));
  }

  it.each<[SettlementStatus, Record<string, unknown>]>([
    [
      "DEBITING",
      {
        seller: [null, [], null, true],
        winner: [null, [], null, false],
        lateWinner: [null, [], null, false],
        loser: [null, [], null, false],
        rejected: [null, [], null, false],
      },
    ],
    [
      "SETTLED",
      {
        seller: [null, ["落札者", "後の落札者"], null, true],
        winner: [true, ["落札者"], null, true],
        lateWinner: [true, ["後の落札者"], null, true],
        loser: [false, [], null, false],
        rejected: [false, [], "INSUFFICIENT_BALANCE", false],
      },
    ],
    [
      "SETTLEMENT_FAILED",
      {
        seller: [null, [], null, true],
        winner: [null, [], null, true],
        lateWinner: [null, [], null, true],
        loser: [null, [], null, false],
        rejected: [null, [], "INSUFFICIENT_BALANCE", false],
      },
    ],
  ])("終了時の精算が%sのとき、立場ごとに見てよい内容だけを返す", async (status, expected) => {
    const { settlementId, users } = await createClosingSettlement(status);
    expect(await readRows(settlementId, users)).toEqual({
      ...expected,
      buyer: null,
      stranger: null,
    });
  });

  it.each<[SettlementStatus, Record<string, unknown>]>([
    ["DEBITING", { seller: [null, [], null, true], buyer: [null, [], null, true] }],
    ["SETTLED", { seller: [null, ["購入者"], null, true], buyer: [true, ["購入者"], null, true] }],
    ["SETTLEMENT_FAILED", { seller: [null, [], null, true], buyer: [null, [], null, true] }],
    [
      "FAILED_RESTORED",
      { seller: [null, [], null, true], buyer: [null, [], "AUTHORIZATION_UNAVAILABLE", true] },
    ],
  ])("即時購入の精算が%sのとき、出品者と購入者だけに返す", async (status, expected) => {
    const { settlementId, users } = await createBuyNowSettlement(
      status,
      status === "FAILED_RESTORED" ? "AUTHORIZATION_UNAVAILABLE" : undefined,
    );
    expect(await readRows(settlementId, users)).toEqual({
      ...expected,
      otherBuyer: null,
      bidder: null,
      stranger: null,
    });
  });

  it("精算の内容と、保存した計算条件を返す", async () => {
    const { settlementId, auctionId, publicCriterionId, privateCriterionId, users } =
      await createClosingSettlement("SETTLED");
    const minimumUnit = "0.0001";

    expect((await list<SettlementSummary>("settlements", users.lateWinner)).data).toEqual([
      {
        settlementId,
        auctionId,
        auctionTitle: "手作りの棚",
        isBuyNow: false,
        status: "SETTLED",
        debitedAt: "2026-12-01T00:00:00.000Z",
        seller: { userId: users.seller.userId, name: "出品者" },
        myRejectionReason: null,
        components: [
          { evaluationCriterionId: publicCriterionId, name: "貢献", weight: 3, minimumUnit },
          { evaluationCriterionId: privateCriterionId, name: null, weight: 2, minimumUnit },
        ],
        packageTick: "0.0005",
        isWinner: true,
        winners: [
          {
            userId: users.lateWinner.userId,
            name: "後の落札者",
            quantity: 1,
            unitPrice: "10.0005",
          },
        ],
        canViewSettlement: true,
      },
    ]);
  });

  it("退会した出品者を、退会後の表示名で返す", async () => {
    const { users } = await createBuyNowSettlement("SETTLED");
    await db
      .update(user)
      .set({ name: "仮ユーザー", profileStatus: "CLOSED" })
      .where(eq(user.id, users.seller.userId));
    expect((await list<SettlementSummary>("settlements", users.buyer)).data).toMatchObject([
      { seller: { name: "仮ユーザー" }, isBuyNow: true },
    ]);
  });

  it("出品・入札・即時購入の精算を合わせ、作成日時の新しい順に20件ずつ返す", async () => {
    const [viewer, other] = await Promise.all([createPayer("本人"), createPayer("相手")]);
    const settlementIds: string[] = [];
    for (const index of Array(21).keys()) {
      const role = (["SELLER", "BIDDER", "BUYER"] as const)[index % 3]!;
      const { id: auctionId } = await auctionFactory.create({
        sellerUserId: role === "SELLER" ? viewer.userId : other.userId,
        buyNowPriceTickCount: new BigNumber(1),
      });
      const { pointsConnectionId } = role === "SELLER" ? other : viewer;
      if (role !== "BUYER") {
        await bidFactory.create({ auctionId, pointsConnectionId, reachedSequence: 1 });
      }
      const { id } = await settlementFactory.create({
        auctionId,
        ...(role === "BUYER" && { pointsConnectionId, quantity: 1 }),
        status: "SETTLED",
        // 保存した順ではなく作成日時で並ぶことを確かめるため、新しい日時から保存する。
        createdAt: hoursLater(20 - index),
      });
      settlementIds.push(id);
    }
    await expectTwoPages<SettlementSummary>("settlements", viewer, {
      newestFirstIds: settlementIds,
      getId: ({ settlementId }) => settlementId,
    });
  });
});
