import { type BatchItem } from "drizzle-orm/batch";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import BigNumber from "bignumber.js";

import { createAuth } from "../../../backend/infrastructure/auth/auth.ts";
import { POINTS_SCOPES } from "../../../backend/infrastructure/auth/link-providers.ts";
import { createTokenCipher } from "../../../backend/infrastructure/auth/token-cipher.ts";
import { createClaimTokenHasher } from "../../../backend/infrastructure/crypto/claim-token-hasher.ts";
import { auction } from "../../../backend/infrastructure/db/schema/auction.ts";
import {
  account,
  rateLimit,
  session,
  user,
  verification,
} from "../../../backend/infrastructure/db/schema/auth.ts";
import { autoBid, bid } from "../../../backend/infrastructure/db/schema/bid.ts";
import { idempotencyResult } from "../../../backend/infrastructure/db/schema/idempotency-result.ts";
import {
  announcement,
  notification,
  type NotificationTarget,
} from "../../../backend/infrastructure/db/schema/notification.ts";
import {
  auctionClaimToken,
  settlement,
  tradeReview,
} from "../../../backend/infrastructure/db/schema/settlement.ts";
import { watchlist } from "../../../backend/infrastructure/db/schema/watchlist.ts";
import {
  CROWD_USERS,
  getPointsSubject,
  SAMPLE_USERS,
  type SampleUser,
  SECOND_POINTS_SUBJECT,
} from "../fixtures/sample-accounts.ts";
import { createTokens } from "./external-services.ts";
import { LOCAL_AUTH_ENV } from "./local-env.ts";
import { createSampleAuctions, getPointsConnectionId } from "./sample-auctions.ts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/** `settlement-settled`で`user-bidder`へ発行済みの、落札証明のトークン。 */
const SAMPLE_CLAIM_TOKEN = "clm_SampleTokenForLocal001";

/** Points連携を持たない利用者。 */
const UNLINKED_USER_IDS: string[] = ["user-unlinked", "user-admin", "user-banned", "user-closed"];

type Statement = BatchItem<"sqlite">;
type NotificationRow = typeof notification.$inferInsert;

/** D1に利用者がいるかを返す。 */
export async function hasData(database: D1Database): Promise<boolean> {
  return (await drizzle(database).select({ id: user.id }).from(user).limit(1)).length > 0;
}

/**
 * D1のすべての行を消す。
 * 入札は追記専用のため、削除を拒否するトリガーを外してから消し、同じ定義で戻す。
 */
export async function clearData(database: D1Database): Promise<void> {
  const db = drizzle(database);
  const trigger = await db.get<{ sql: string }>(
    sql`SELECT sql FROM sqlite_master WHERE name = 'bid_reject_delete'`,
  );
  await db.batch([
    db.run(sql`DROP TRIGGER bid_reject_delete`),
    ...[
      auctionClaimToken,
      tradeReview,
      notification,
      announcement,
      watchlist,
      idempotencyResult,
      settlement,
      autoBid,
      bid,
      auction,
      account,
      session,
      verification,
      rateLimit,
      user,
    ].map((table) => db.delete(table)),
    db.run(sql.raw(trigger.sql)),
  ]);
}

/** 空のD1へ、見本データを入れる。 */
export async function seedSampleData(database: D1Database): Promise<void> {
  const db = drizzle(database);
  const now = Date.now();
  const at = (offset: number) => new Date(now + offset);
  const samples = createSampleAuctions(now);

  const statements: Statement[] = [
    ...[...SAMPLE_USERS, ...CROWD_USERS].map((item: SampleUser, index) =>
      db.insert(user).values({
        id: item.userId,
        name: item.name,
        email: `${item.userId}@users.invalid`,
        role: item.role ?? null,
        banned: item.isBanned ?? false,
        banReason: item.isBanned ? "規約違反" : null,
        profileStatus: item.isClosed ? "CLOSED" : "ACTIVE",
        externalAccounts: JSON.stringify(item.externalAccounts ?? []),
        createdAt: at(-60 * DAY + index * HOUR),
      }),
    ),
    ...(await createAccountRows()).map((row) => db.insert(account).values(row)),
    ...samples.flatMap(({ auction: row, bids, settlements }) => [
      // 入札は開催中のオークションにしか追加できないため、入札を入れてから状態を変える。
      db.insert(auction).values(bids.length > 0 ? { ...row, status: "OPEN" } : row),
      ...bids.map((bidRow) => db.insert(bid).values(bidRow)),
      ...(bids.length > 0
        ? [db.update(auction).set({ status: row.status }).where(eq(auction.id, row.id))]
        : []),
      ...settlements.map((settlementRow) => db.insert(settlement).values(settlementRow)),
    ]),
    db
      .insert(autoBid)
      .values([
        createAutoBid("auction-open", "user-bidder", 9),
        createAutoBid("auction-many-bids", "crowd-40", 500),
      ]),
    db
      .insert(watchlist)
      .values(
        ["auction-open", "auction-scheduled", "auction-cancelled", "auction-settled"].map(
          (auctionId) => ({ userId: "user-bidder", auctionId, createdAt: at(-DAY) }),
        ),
      ),
    ...createReviews().map((row) => db.insert(tradeReview).values(row)),
    db.insert(auctionClaimToken).values({
      id: "claim-settled",
      settlementId: "settlement-settled",
      winnerUserId: "user-bidder",
      tokenHash: createClaimTokenHasher(LOCAL_AUTH_ENV.CLAIM_TOKEN_HMAC_KEY)(SAMPLE_CLAIM_TOKEN),
      createdAt: at(-2 * DAY),
      updatedAt: at(-2 * DAY),
    }),
    ...ANNOUNCEMENTS.map(({ id, content }, index) =>
      db.insert(announcement).values({
        id,
        content,
        senderUserId: "user-admin",
        createdAt: at(-(index + 1) * DAY),
      }),
    ),
    ...createNotifications().map((row) => db.insert(notification).values(row)),
  ];
  // D1の1回の`batch()`を大きくしすぎないように、分けて送る。
  for (let start = 0; start < statements.length; start += 100) {
    await db.batch(statements.slice(start, start + 100) as [Statement, ...Statement[]]);
  }

  function createAutoBid(auctionId: string, userId: string, ticks: number) {
    return {
      auctionId,
      userId,
      autoBidMaxTickCount: new BigNumber(ticks),
      createdAt: at(-HOUR),
      updatedAt: at(-HOUR),
    };
  }

  /** 相互の評価。評価の平均とページ送りを確かめられるように、終了した出品の多くへ付ける。 */
  function createReviews(): (typeof tradeReview.$inferInsert)[] {
    const review = (
      settlementId: string,
      reviewerUserId: string,
      rating: number,
      comment: string,
      offset: number,
    ) => ({
      settlementId,
      winnerUserId: "user-bidder",
      reviewerUserId,
      rating,
      comment,
      createdAt: at(offset),
      updatedAt: at(offset),
    });
    return [
      review(
        "settlement-settled",
        "user-seller",
        5,
        "迅速なお取引をありがとうございました🙏\nまたお願いします。",
        -2 * DAY,
      ),
      review(
        "settlement-buy-now-settled",
        "user-bidder",
        4,
        "Great quality! 梱包も丁寧でした。",
        -HOUR,
      ),
      ...Array.from({ length: 25 }, (_, index) => [
        review(
          `settlement-paged-${index + 1}`,
          "user-seller",
          (index % 5) + 1,
          index % 3 ? `取引${index + 1}の評価です。` : "",
          -(11 + index) * DAY,
        ),
        review(
          `settlement-paged-${index + 1}`,
          "user-bidder",
          5 - (index % 3),
          `購入${index + 1}の評価です。`,
          -(11 + index) * DAY,
        ),
      ]).flat(),
    ];
  }

  function createNotifications(): NotificationRow[] {
    let sequence = 0;
    const notify = (
      recipientUserId: string,
      notificationType: NotificationRow["notificationType"],
      subject: { target: NotificationTarget } | { announcementId: string },
      { offset, isRead = false }: { offset: number; isRead?: boolean },
    ): NotificationRow => ({
      id: `notification-${++sequence}`,
      recipientUserId,
      notificationType,
      target: null,
      ...subject,
      readAt: isRead ? at(offset + HOUR) : null,
      createdAt: at(offset),
    });
    const auctionOf = (auctionId: string) => ({ target: { auctionId } });
    const settlementOf = (settlementId: string) => ({ target: { settlementId } });
    const reviewed = {
      target: { settlementId: "settlement-settled", winnerUserId: "user-bidder" },
    };
    return [
      notify("user-bidder", "BID_OUTBID", auctionOf("auction-open"), { offset: -HOUR }),
      notify("user-bidder", "AUTO_BID_LIMIT_REACHED", auctionOf("auction-open"), {
        offset: -2 * HOUR,
      }),
      notify("user-bidder", "AUCTION_CLOSED", auctionOf("auction-debiting"), { offset: -3 * HOUR }),
      notify("user-bidder", "AUCTION_WON", settlementOf("settlement-settled"), {
        offset: -4 * HOUR,
      }),
      notify("user-bidder", "BUY_NOW_SETTLED", settlementOf("settlement-buy-now-settled"), {
        offset: -5 * HOUR,
      }),
      notify("user-bidder", "SETTLEMENT_FAILED", settlementOf("settlement-failed"), {
        offset: -6 * HOUR,
        isRead: true,
      }),
      notify("user-bidder", "AUCTION_CANCELLED", auctionOf("auction-cancelled"), {
        offset: -7 * HOUR,
        isRead: true,
      }),
      notify("user-bidder", "REVIEW_RECEIVED", reviewed, { offset: -8 * HOUR }),
      notify("user-long", "AUCTION_LOST", auctionOf("auction-settled"), { offset: -HOUR }),
      notify("user-rival", "SETTLEMENT_FAILED", auctionOf("auction-settlement-failed"), {
        offset: -HOUR,
      }),
      notify("user-poor", "BUY_NOW_FAILED", settlementOf("settlement-buy-now-insufficient"), {
        offset: -HOUR,
      }),
      notify(
        "user-reauth",
        "POINTS_REAUTH_REQUIRED",
        { target: { pointsConnectionId: getPointsConnectionId("user-reauth") } },
        { offset: -HOUR },
      ),
      notify("user-seller", "AUCTION_CLOSED", auctionOf("auction-no-winner"), {
        offset: -4 * DAY,
        isRead: true,
      }),
      notify("user-seller", "AUCTION_SETTLED", settlementOf("settlement-settled"), {
        offset: -2 * HOUR,
      }),
      notify("user-seller", "BUY_NOW_SETTLED", settlementOf("settlement-buy-now-settled"), {
        offset: -HOUR,
      }),
      notify("user-seller", "SETTLEMENT_FAILED", settlementOf("settlement-failed"), {
        offset: -2 * DAY,
      }),
      ...[...SAMPLE_USERS.filter((item) => !("isClosed" in item)), ...CROWD_USERS].flatMap(
        ({ userId }) =>
          ANNOUNCEMENTS.map(({ id }, index) =>
            notify(
              userId,
              "ANNOUNCEMENT",
              { announcementId: id },
              { offset: -(index + 1) * DAY, isRead: index > 0 },
            ),
          ),
      ),
      // 未読の件数が`99+`になる利用者。
      ...Array.from({ length: 120 }, (_, index) =>
        notify("user-rival", "AUCTION_CLOSED", auctionOf("auction-debiting"), {
          offset: -(index + 2) * HOUR,
        }),
      ),
    ];
  }
}

// --------------------------------------------------

const ANNOUNCEMENTS = [
  {
    id: "announcement-both",
    content: {
      ja: {
        title: "メンテナンスのお知らせ",
        body: "12月30日の2時から4時まで、入札と出品を停止します。\n\n詳しくは https://example.com/maintenance をご覧ください。",
      },
      en: {
        title: "Scheduled maintenance",
        body: "Bidding and listing will be unavailable from 2:00 to 4:00 on December 30.\n\nSee https://example.com/maintenance for details.",
      },
    },
  },
  {
    id: "announcement-ja-only",
    content: {
      ja: { title: "日本語だけのお知らせ 🎍", body: "年末年始も通常どおりご利用いただけます。" },
    },
  },
  {
    id: "announcement-long",
    content: {
      en: {
        title: "An English-only announcement with a rather long title to check wrapping on phones",
        body: "This is a long announcement.\n\n".repeat(40),
      },
    },
  },
];

/** ログイン・Points・Accountsの連携。 */
async function createAccountRows(): Promise<(typeof account.$inferInsert)[]> {
  // 連携のトークンは、アプリと同じ標準の暗号化で保存する。暗号化ではD1を読まない。
  const cipher = createTokenCipher(createAuth({ ...LOCAL_AUTH_ENV, DB: undefined as never }));
  const createPointsRow = async (userId: string, { id, sub }: { id: string; sub: string }) => {
    const { access_token: accessToken, refresh_token: refreshToken } = createTokens(sub);
    const isActive = userId !== "user-reauth";
    return {
      id,
      userId,
      providerId: "points-local",
      accountId: sub,
      accessToken: isActive ? await cipher.encrypt(accessToken) : null,
      refreshToken: isActive ? await cipher.encrypt(refreshToken) : null,
      scope: POINTS_SCOPES.join(" "),
    };
  };
  const users: SampleUser[] = [...SAMPLE_USERS, ...CROWD_USERS];
  return [
    ...users.map(({ userId }) => ({
      id: `login-google-${userId}`,
      userId,
      providerId: "google",
      accountId: `google-${userId}`,
    })),
    ...users.flatMap(({ userId, gitHubId }) =>
      gitHubId
        ? [
            {
              id: `login-github-${userId}`,
              userId,
              providerId: "github",
              accountId: String(gitHubId),
            },
          ]
        : [],
    ),
    ...(await Promise.all(
      users
        .filter(({ userId }) => !UNLINKED_USER_IDS.includes(userId))
        .map(({ userId }) =>
          createPointsRow(userId, {
            id: getPointsConnectionId(userId),
            sub: getPointsSubject(userId),
          }),
        ),
    )),
    await createPointsRow("user-seller", {
      id: "connection-user-seller-second",
      sub: SECOND_POINTS_SUBJECT,
    }),
    {
      id: "accounts-connection-user-seller",
      userId: "user-seller",
      providerId: "accounts",
      accountId: "accounts-user-seller",
      verifiedAccounts: JSON.stringify([
        {
          service: "github",
          accountName: "sato-koubou",
          url: "https://github.com/sato-koubou",
          verifiedAt: "2026-11-03T01:23:45.000Z",
        },
        {
          service: null,
          accountName: null,
          url: "https://sato-koubou.example.com/",
          verifiedAt: "2026-11-03T01:23:45.000Z",
        },
      ]),
    },
  ];
}
