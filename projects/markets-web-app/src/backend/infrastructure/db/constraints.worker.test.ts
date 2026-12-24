import BigNumber from "bignumber.js";
import { env } from "cloudflare:workers";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import { createUser } from "../../test/support/auth.ts";
import {
  auctionFactory,
  bidFactory,
  pointsConnectionFactory,
  settlementFactory,
} from "../../test/support/factories.ts";
import { auction } from "./schema/auction.ts";
import { user } from "./schema/auth.ts";
import { bid } from "./schema/bid.ts";
import { announcement, notification } from "./schema/notification.ts";
import { settlement, tradeReview } from "./schema/settlement.ts";

/**
 * 業務の規則を、D1の制約とトリガーでも守ることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */

const db = drizzle(env.DB);

/** D1が、`reason`を理由に拒否することを確かめる。 */
async function expectRejected(query: PromiseLike<unknown>, reason: string): Promise<void> {
  await expect(query).rejects.toMatchObject({
    cause: { message: expect.stringContaining(reason) },
  });
}

/** 出品者と、入札者のPoints連携を作る。 */
async function createParties() {
  const { id: sellerUserId } = await createUser();
  const { id: bidderUserId } = await createUser();
  const { id: pointsConnectionId } = await pointsConnectionFactory.create({ userId: bidderUserId });
  return { sellerUserId, bidderUserId, pointsConnectionId };
}

describe("入札", () => {
  it("開催中のオークションに追加できる", async () => {
    const { sellerUserId, pointsConnectionId } = await createParties();
    const { id: auctionId } = await auctionFactory.create({ sellerUserId });

    await bidFactory.create({ auctionId, pointsConnectionId, quantity: 3 });

    const rows = await db.select().from(bid).where(eq(bid.auctionId, auctionId));
    expect(rows).toMatchObject([{ pointsConnectionId, quantity: 3 }]);
  });

  it.each(["SCHEDULED", "CLOSING", "CANCELLED"] as const)(
    "%sのオークションには追加できない",
    async (status) => {
      const { sellerUserId, pointsConnectionId } = await createParties();
      const { id: auctionId } = await auctionFactory.create({ sellerUserId, status });

      await expectRejected(
        bidFactory.create({ auctionId, pointsConnectionId }),
        "auction is not open",
      );
    },
  );

  it("保存した後は、更新も削除もできない", async () => {
    const { sellerUserId, pointsConnectionId } = await createParties();
    const { id: auctionId } = await auctionFactory.create({ sellerUserId });
    const { reachedSequence } = await bidFactory.create({ auctionId, pointsConnectionId });
    const target = and(eq(bid.auctionId, auctionId), eq(bid.reachedSequence, reachedSequence));

    await expectRejected(db.update(bid).set({ quantity: 2 }).where(target), "bid is append-only");
    await expectRejected(db.delete(bid).where(target), "bid is append-only");
  });

  it("同じ到達順の入札は、1件だけ保存できる", async () => {
    const { sellerUserId, pointsConnectionId } = await createParties();
    const { id: auctionId } = await auctionFactory.create({ sellerUserId });
    await bidFactory.create({ auctionId, pointsConnectionId, reachedSequence: 1 });

    await expectRejected(
      bidFactory.create({ auctionId, pointsConnectionId, reachedSequence: 1 }),
      "UNIQUE constraint failed",
    );
  });
});

describe("オークションの計算条件", () => {
  const changes: [string, () => Promise<Partial<typeof auction.$inferInsert>>][] = [
    ["出品者", async () => ({ sellerUserId: (await createUser()).id })],
    ["接続先", async () => ({ providerId: "points-other" })],
    ["販売数量", async () => ({ quantity: 2 })],
    ["即決価格", async () => ({ buyNowPriceTickCount: new BigNumber(5) })],
    ["パッケージ名", async () => ({ packageNames: ["新しいパッケージ"] })],
    [
      "評価軸",
      async () => ({
        pointPackageComponents: auctionFactory.build().pointPackageComponents,
      }),
    ],
  ];

  it.each(changes)("開始前は、%sを変えられる", async (_, change) => {
    const { id: sellerUserId } = await createUser();
    const { id } = await auctionFactory.create({ sellerUserId, status: "SCHEDULED" });
    const values = await change();

    const [row] = await db.update(auction).set(values).where(eq(auction.id, id)).returning();

    expect(row).toMatchObject(values);
  });

  it.each(changes)("開始した後は、%sを変えられない", async (_, change) => {
    const { id: sellerUserId } = await createUser();
    const { id } = await auctionFactory.create({ sellerUserId });

    await expectRejected(
      db
        .update(auction)
        .set(await change())
        .where(eq(auction.id, id)),
      "auction terms are fixed",
    );
  });

  it("開始した後も、状態・現在価格・延長した終了時刻は変えられる", async () => {
    const { id: sellerUserId } = await createUser();
    const { id, endsAt } = await auctionFactory.create({
      sellerUserId,
      extensionThresholdSeconds: 60,
      extensionDurationSeconds: 60,
      maxExtensions: 1,
    });
    const values = {
      currentPrice: new BigNumber("1.5"),
      endsAt: new Date(endsAt.getTime() + 60_000),
      extensionCount: 1,
      status: "CLOSING" as const,
      version: 2,
    };

    const [row] = await db.update(auction).set(values).where(eq(auction.id, id)).returning();

    expect(row).toMatchObject(values);
  });
});

describe("オークションの値", () => {
  it.each([
    ["0個の販売数量", { quantity: 0 }],
    ["開始より前の終了時刻", { endsAt: new Date(0) }],
    ["一部だけの終了延長の設定", { extensionThresholdSeconds: 60 }],
    ["設定のない終了延長の回数", { extensionCount: 1 }],
  ])("%sは保存できない", async (_, values) => {
    const { id: sellerUserId } = await createUser();

    await expectRejected(
      auctionFactory.create({ sellerUserId, ...values }),
      "CHECK constraint failed",
    );
  });
});

describe("列に決めた値の種類", () => {
  it.each([
    ["一覧にない状態", sql`status = 'open'`],
    ["配列ではないJSON", sql`package_names = '{}'`],
  ])("%sは保存できない", async (_, assignment) => {
    const { id: sellerUserId } = await createUser();
    const { id } = await auctionFactory.create({ sellerUserId, status: "SCHEDULED" });

    await expectRejected(
      db.run(sql`UPDATE auction SET ${assignment} WHERE id = ${id}`),
      "CHECK constraint failed",
    );
  });
});

describe("相互評価", () => {
  it.each([0, 6])("%iの評価は保存できない", async (rating) => {
    const { sellerUserId, bidderUserId } = await createParties();
    const { id: auctionId } = await auctionFactory.create({ sellerUserId });
    const { id: settlementId } = await settlementFactory.create({ auctionId });

    await expectRejected(
      db.insert(tradeReview).values({
        settlementId,
        winnerUserId: bidderUserId,
        reviewerUserId: sellerUserId,
        rating,
        comment: "",
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
      "CHECK constraint failed",
    );
  });
});

describe("精算", () => {
  it("終了時の精算は、オークションごとに1件だけ保存できる", async () => {
    const { id: sellerUserId } = await createUser();
    const { id: auctionId } = await auctionFactory.create({ sellerUserId });
    await settlementFactory.create({ auctionId });

    await expectRejected(settlementFactory.create({ auctionId }), "UNIQUE constraint failed");
  });

  it("即時購入の精算は、終了時の精算とは別に何件でも保存できる", async () => {
    const { sellerUserId, pointsConnectionId } = await createParties();
    const { id: auctionId } = await auctionFactory.create({ sellerUserId });
    await settlementFactory.create({ auctionId });
    await settlementFactory.create({ auctionId, pointsConnectionId, quantity: 1 });
    await settlementFactory.create({ auctionId, pointsConnectionId, quantity: 2 });

    const rows = await db.select().from(settlement).where(eq(settlement.auctionId, auctionId));
    expect(rows).toHaveLength(3);
  });

  it("即時購入の数量は、保存した後に変えられない", async () => {
    const { sellerUserId, pointsConnectionId } = await createParties();
    const { id: auctionId } = await auctionFactory.create({ sellerUserId });
    const { id } = await settlementFactory.create({ auctionId, pointsConnectionId, quantity: 2 });

    await expectRejected(
      db.update(settlement).set({ quantity: 1 }).where(eq(settlement.id, id)),
      "settlement quantity is fixed",
    );
  });

  it("数量のほかの、精算の進行は更新できる", async () => {
    const { sellerUserId, bidderUserId, pointsConnectionId } = await createParties();
    const { id: auctionId } = await auctionFactory.create({ sellerUserId });
    const { id } = await settlementFactory.create({ auctionId, pointsConnectionId, quantity: 2 });
    const values = {
      status: "FAILED_RESTORED" as const,
      rejectedUsers: [{ userId: bidderUserId, reason: "INSUFFICIENT_BALANCE" as const }],
      nextAttemptAt: null,
    };

    const [row] = await db.update(settlement).set(values).where(eq(settlement.id, id)).returning();

    expect(row).toMatchObject({ ...values, quantity: 2 });
  });

  it("同じ冪等キーは、2件に使えない", async () => {
    const { id: sellerUserId } = await createUser();
    const idempotencyKey = nanoid();
    const [first, second] = await Promise.all([
      auctionFactory.create({ sellerUserId }),
      auctionFactory.create({ sellerUserId }),
    ]);
    await settlementFactory.create({ auctionId: first.id, idempotencyKey });

    await expectRejected(
      settlementFactory.create({ auctionId: second.id, idempotencyKey }),
      "UNIQUE constraint failed",
    );
  });

  it.each([
    ["終了時の精算の確保の復元", { status: "FAILED_RESTORED" as const }],
    ["終わっていない精算の引き落とし日時", { debitedAt: new Date() }],
    ["終了時の精算の数量", { quantity: 1 }],
  ])("%sは保存できない", async (_, values) => {
    const { id: sellerUserId } = await createUser();
    const { id: auctionId } = await auctionFactory.create({ sellerUserId });

    await expectRejected(
      settlementFactory.create({ auctionId, ...values }),
      "CHECK constraint failed",
    );
  });
});

describe("Points連携", () => {
  it("同じPoints名義は、2人のMarkets本人に連携できない", async () => {
    const [first, second] = await Promise.all([createUser(), createUser()]);
    const { accountId } = await pointsConnectionFactory.create({ userId: first.id });

    await expectRejected(
      pointsConnectionFactory.create({ userId: second.id, accountId }),
      "UNIQUE constraint failed",
    );
  });
});

describe("自動通知", () => {
  it("対象のIDがなければ保存できない", async () => {
    const { id: recipientUserId } = await createUser();

    await expectRejected(
      db.insert(notification).values({
        id: nanoid(),
        recipientUserId,
        notificationType: "AUCTION_WON",
        createdAt: new Date(),
      }),
      "CHECK constraint failed",
    );
  });
});

describe("お知らせの通知", () => {
  it("同じお知らせは、同じ人に1件だけ保存できる", async () => {
    const { id: senderUserId } = await createUser();
    const { id: recipientUserId } = await createUser();
    const announcementId = nanoid();
    await db.insert(announcement).values({
      id: announcementId,
      content: { ja: { title: "お知らせ", body: "本文" } },
      senderUserId,
      createdAt: new Date(),
    });
    const saveNotification = () =>
      db.insert(notification).values({
        id: nanoid(),
        recipientUserId,
        notificationType: "ANNOUNCEMENT",
        announcementId,
        createdAt: new Date(),
      });
    await saveNotification();

    await expectRejected(saveNotification(), "UNIQUE constraint failed");
  });
});

describe("利用者", () => {
  it("取引の記録が参照する利用者は、削除できない", async () => {
    const { id: sellerUserId } = await createUser();
    await auctionFactory.create({ sellerUserId });

    await expectRejected(
      db.delete(user).where(eq(user.id, sellerUserId)),
      "FOREIGN KEY constraint failed",
    );
  });
});
