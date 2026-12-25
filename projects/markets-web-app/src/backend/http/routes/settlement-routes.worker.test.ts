import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import type { Settlement } from "../../../shared/contracts/settlements.ts";
import { user } from "../../infrastructure/db/schema/auth.ts";
import { notification } from "../../infrastructure/db/schema/notification.ts";
import { tradeReview } from "../../infrastructure/db/schema/settlement.ts";
import { createSignedInUser } from "../../test/support/auth.ts";
import { settlementFactory } from "../../test/support/factories.ts";
import {
  createBuyNowSettlement,
  createClosingSettlement,
  createPricedAuction,
  DEBITED_AT,
  type SettlementStatus,
  type SignedInUser,
} from "../../test/support/settlements.ts";

/**
 * 精算の取得と、相互評価のAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#精算の画面とapi
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#相互評価
 */

const db = drizzle(env.DB);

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

async function getSettlement(settlementId: string, { headers }: SignedInUser) {
  const response = await query(settlementId, headers);
  expect(response.status).toBe(200);
  return (await response.json<{ data: Settlement }>()).data;
}

/**
 * 利用者ごとに見える内容を、表と比べられる形にする。
 * 取得できなければ`404`、取得できれば落札者の表示名と除かれた理由を返す。
 */
async function readVisibility(settlementId: string, users: Record<string, SignedInUser>) {
  const entries = Object.entries(users).map(async ([role, { headers }]) => {
    const response = await query(settlementId, headers);
    if (response.status !== 200) return [role, response.status] as const;
    const { data } = await response.json<{ data: Settlement }>();
    return [role, [data.winners.map(({ name }) => name), data.myRejectionReason]] as const;
  });
  return Object.fromEntries(await Promise.all(entries));
}

// --------------------------------------------------

describe("getSettlement", () => {
  it.each<[SettlementStatus, Record<string, unknown>]>([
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

  it.each<[SettlementStatus, Record<string, unknown>]>([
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

    const readReviews = async (viewer: SignedInUser) =>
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
    const { auctionId } = await createPricedAuction(seller);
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

// --------------------------------------------------

describe("replaceReview", () => {
  function putReview(
    { settlementId, winnerUserId }: { settlementId: string; winnerUserId: string },
    review: object,
    headers?: Headers,
  ) {
    const requestHeaders = new Headers(headers);
    requestHeaders.set("Origin", env.APP_ORIGIN);
    requestHeaders.set("Content-Type", "application/json");
    return exports.default.fetch(
      new Request(
        `${env.APP_ORIGIN}/api/v1/settlements/${settlementId}/winners/${winnerUserId}/review`,
        { method: "PUT", headers: requestHeaders, body: JSON.stringify(review) },
      ),
    );
  }

  function listSavedReviews(settlementId: string) {
    return db.select().from(tradeReview).where(eq(tradeReview.settlementId, settlementId));
  }

  function listReceivedNotifications({ userId }: SignedInUser) {
    return db
      .select({ notificationType: notification.notificationType, target: notification.target })
      .from(notification)
      .where(eq(notification.recipientUserId, userId));
  }

  it("出品者と落札者が互いに付けた評価を、本人と相手の立場に合わせて保存する", async () => {
    const { settlementId, users } = await createClosingSettlement("SETTLED");
    const { seller, winner } = users;
    const trade = { settlementId, winnerUserId: winner.userId };
    const [fromSeller, fromWinner] = [
      { rating: 5, comment: "丁寧でした" },
      { rating: 1, comment: "" },
    ];

    const response = await putReview(trade, fromSeller, seller.headers);
    expect(response.status).toBe(200);
    expect((await response.json<{ data: unknown }>()).data).toEqual(fromSeller);
    expect((await putReview(trade, fromWinner, winner.headers)).status).toBe(200);

    expect((await getSettlement(settlementId, winner)).winners).toMatchObject([
      { review: fromWinner, receivedReview: fromSeller },
    ]);
    expect((await getSettlement(settlementId, seller)).winners).toMatchObject([
      { userId: winner.userId, review: fromSeller, receivedReview: fromWinner },
      { review: null, receivedReview: null },
    ]);
  });

  it("編集では同じ評価を置き換え、省いたコメントを空にする", async () => {
    const { settlementId, users } = await createClosingSettlement("SETTLED");
    const trade = { settlementId, winnerUserId: users.winner.userId };
    await db.insert(tradeReview).values({
      ...trade,
      reviewerUserId: users.winner.userId,
      rating: 5,
      comment: "届きました",
      createdAt: DEBITED_AT,
      updatedAt: DEBITED_AT,
    });

    const response = await putReview(trade, { rating: 3 }, users.winner.headers);

    expect((await response.json<{ data: unknown }>()).data).toEqual({ rating: 3, comment: "" });
    const saved = await listSavedReviews(settlementId);
    expect(saved).toMatchObject([{ rating: 3, comment: "", createdAt: DEBITED_AT }]);
    expect(saved[0]!.updatedAt).not.toEqual(DEBITED_AT);
  });

  it("初めての評価だけを、評価された人へ1件知らせる", async () => {
    const { settlementId, users } = await createClosingSettlement("SETTLED");
    const { seller, winner, lateWinner } = users;
    const trade = { settlementId, winnerUserId: winner.userId };

    // 送信のボタンを続けて押し、要求が重なった場合も含む。
    await Promise.all([4, 5].map((rating) => putReview(trade, { rating }, seller.headers)));
    await putReview(trade, { rating: 3 }, seller.headers);
    const received = [{ notificationType: "REVIEW_RECEIVED", target: trade }];
    expect(await listReceivedNotifications(winner)).toEqual(received);
    expect(await listReceivedNotifications(seller)).toEqual([]);

    await putReview(trade, { rating: 3 }, winner.headers);
    expect(await listReceivedNotifications(seller)).toEqual(received);
    expect(await listReceivedNotifications(winner)).toEqual(received);
    expect(await listReceivedNotifications(lateWinner)).toEqual([]);
  });

  it("退会した相手への評価は、保存して通知を作らない", async () => {
    const { settlementId, users } = await createBuyNowSettlement("SETTLED");
    const { seller, buyer } = users;
    await db.update(user).set({ profileStatus: "CLOSED" }).where(eq(user.id, buyer.userId));

    const trade = { settlementId, winnerUserId: buyer.userId };
    expect((await putReview(trade, { rating: 4 }, seller.headers)).status).toBe(200);

    expect(await listSavedReviews(settlementId)).toMatchObject([{ rating: 4 }]);
    expect(await listReceivedNotifications(buyer)).toEqual([]);
  });

  it("本人の取引でない評価と、落札者でない人の評価を404で拒否する", async () => {
    const { settlementId, users } = await createClosingSettlement("SETTLED");
    const { seller, winner, lateWinner, loser, rejected, buyer, stranger } = users;
    const statusOf = async (reviewer: SignedInUser, { userId }: SignedInUser) =>
      (await putReview({ settlementId, winnerUserId: userId }, { rating: 1 }, reviewer.headers))
        .status;

    expect(await statusOf(lateWinner, winner)).toBe(404);
    expect(await statusOf(stranger, winner)).toBe(404);
    for (const notWinner of [seller, loser, rejected, buyer]) {
      expect(await statusOf(seller, notWinner)).toBe(404);
      expect(await statusOf(notWinner, notWinner)).toBe(404);
    }
    const missing = { settlementId: nanoid(), winnerUserId: winner.userId };
    const response = await putReview(missing, { rating: 1 }, seller.headers);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    expect(await listSavedReviews(settlementId)).toEqual([]);
  });

  it.each(["DEBITING", "SETTLEMENT_FAILED"] as const)(
    "%sの精算への評価を404で拒否し、通知を作らない",
    async (status) => {
      const { settlementId, users } = await createBuyNowSettlement(status);
      const { seller, buyer } = users;
      const trade = { settlementId, winnerUserId: buyer.userId };
      expect((await putReview(trade, { rating: 1 }, seller.headers)).status).toBe(404);
      expect(await listSavedReviews(settlementId)).toEqual([]);
      expect(await listReceivedNotifications(buyer)).toEqual([]);
    },
  );

  it("コメントは2,000文字まで、改行をそろえて保存する", async () => {
    const { settlementId, users } = await createBuyNowSettlement("SETTLED");
    const { seller, buyer } = users;
    const response = await putReview(
      { settlementId, winnerUserId: buyer.userId },
      { rating: 5, comment: `1行目\r\n${"😀".repeat(1_996)}` },
      seller.headers,
    );
    expect((await response.json<{ data: unknown }>()).data).toEqual({
      rating: 5,
      comment: `1行目\n${"😀".repeat(1_996)}`,
    });
  });

  it.each([
    [{}, "rating", "REQUIRED"],
    [{ rating: 0 }, "rating", "OUT_OF_RANGE"],
    [{ rating: 6 }, "rating", "OUT_OF_RANGE"],
    [{ rating: 4.5 }, "rating", "INVALID_TYPE"],
    [{ rating: 5, comment: "あ".repeat(2_001) }, "comment", "INVALID_LENGTH"],
    [{ rating: 5, comment: "\u0000" }, "comment", "INVALID_FORMAT"],
  ])("入力の誤り%#を、項目とコードで返す", async (review, field, code) => {
    const { headers } = await createSignedInUser();
    const response = await putReview(
      { settlementId: nanoid(), winnerUserId: nanoid() },
      review,
      headers,
    );
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ errors: [{ field, code }] });
  });

  it("ログインしていなければ401を返す", async () => {
    const trade = { settlementId: nanoid(), winnerUserId: nanoid() };
    expect((await putReview(trade, { rating: 5 })).status).toBe(401);
  });
});
