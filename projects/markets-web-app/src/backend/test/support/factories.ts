import { faker } from "@faker-js/faker";
import BigNumber from "bignumber.js";
import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { Factory } from "fishery";
import { nanoid } from "nanoid";

import { auction } from "../../infrastructure/db/schema/auction.ts";
import { account } from "../../infrastructure/db/schema/auth.ts";
import { bid } from "../../infrastructure/db/schema/bid.ts";
import { announcement, notification } from "../../infrastructure/db/schema/notification.ts";
import { settlement } from "../../infrastructure/db/schema/settlement.ts";

const db = drizzle(env.DB);

/**
 * 表の行を作るfactoryを定義する。
 * `build()`は値だけを返し、`create()`はD1へ保存した行を返す。
 * 外部キーの既定値は存在しないIDのため、`create()`では必ず指定する。
 */
function defineRowFactory<T extends SQLiteTable>(
  table: T,
  generate: (sequence: number) => T["$inferInsert"],
) {
  return Factory.define<T["$inferInsert"], never, T["$inferSelect"], Partial<T["$inferInsert"]>>(
    ({ sequence, onCreate }) => {
      onCreate(async (row) => {
        const [saved] = await db.insert(table).values(row).returning();
        return saved as T["$inferSelect"];
      });
      return generate(sequence);
    },
  );
}

/** 有効なPoints連携の`account`の行。 */
export const pointsConnectionFactory = defineRowFactory(account, () => ({
  id: nanoid(),
  accountId: nanoid(),
  providerId: "points-local",
  userId: nanoid(),
  accessToken: "encrypted-access-token",
  refreshToken: "encrypted-refresh-token",
  scope: "openid offline_access points:read points:edit",
  updatedAt: new Date(),
}));

/** 開催中のオークション。 */
export const auctionFactory = defineRowFactory(auction, () => {
  const now = Date.now();
  return {
    id: nanoid(),
    sellerUserId: nanoid(),
    providerId: "points-local",
    pointPackageComponents: [
      {
        evaluationCriterionId: nanoid(),
        weight: 1,
        minimumUnit: "1",
        buyNowEnabled: true,
        publicName: faker.word.noun(),
      },
    ],
    title: faker.commerce.productName(),
    quantity: 1,
    startsAt: new Date(now - 60 * 60 * 1000),
    endsAt: new Date(now + 60 * 60 * 1000),
    status: "OPEN" as const,
    createdAt: new Date(now),
    updatedAt: new Date(now),
  };
});

/** 手動の入札。 */
export const bidFactory = defineRowFactory(bid, (sequence) => ({
  auctionId: nanoid(),
  pointsConnectionId: nanoid(),
  bidType: "MANUAL" as const,
  quantity: 1,
  priceTickCount: new BigNumber(sequence),
  reachedSequence: sequence,
  bidAt: new Date(),
}));

/**
 * 終了時の精算。
 * 即時購入の精算では、`pointsConnectionId`と`quantity`を指定する。
 */
export const settlementFactory = defineRowFactory(settlement, () => ({
  id: nanoid(),
  auctionId: nanoid(),
  idempotencyKey: nanoid(),
  status: "DEBITING" as const,
  createdAt: new Date(),
  updatedAt: new Date(),
}));

/**
 * 管理者が送ったお知らせ。
 * 指定した言語だけを持たせられるように、内容の既定値を空にする。
 */
export const announcementFactory = defineRowFactory(announcement, () => ({
  id: nanoid(),
  content: {},
  senderUserId: nanoid(),
  createdAt: new Date(),
}));

/**
 * 未読の自動通知。
 * 指定した項目だけを持たせられるように、対象の既定値を空にする。
 * お知らせでは、`notificationType`と`announcementId`を指定し、`target`を`null`にする。
 */
export const notificationFactory = defineRowFactory(notification, () => ({
  id: nanoid(),
  recipientUserId: nanoid(),
  notificationType: "AUCTION_CLOSED" as const,
  target: {},
  createdAt: new Date(),
}));
