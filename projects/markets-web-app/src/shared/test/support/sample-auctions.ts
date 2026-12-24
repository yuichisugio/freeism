import BigNumber from "bignumber.js";

import { rankBidders } from "../../../backend/domain/bid-standings.ts";
import { calculatePackageTick } from "../../../backend/domain/point-package-components.ts";
import type { auction } from "../../../backend/infrastructure/db/schema/auction.ts";
import type { bid } from "../../../backend/infrastructure/db/schema/bid.ts";
import type { settlement } from "../../../backend/infrastructure/db/schema/settlement.ts";
import { calculateCurrentPriceTickCount } from "../../utils/bid-ranking.ts";
import {
  CRITERIA,
  type Criterion,
  CROWD_USERS,
  type SampleUserId,
} from "../fixtures/sample-accounts.ts";

/** 見本のオークションの、入札と精算を含む行。 */
export interface SampleAuction {
  auction: typeof auction.$inferInsert;
  bids: (typeof bid.$inferInsert)[];
  settlements: (typeof settlement.$inferInsert)[];
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 見本では進めない精算の、次の試行時刻までの時間。 */
const NEVER = 365 * DAY;

/** 利用者の、入札と精算に使うPoints連携のID。 */
export function getPointsConnectionId(userId: string): string {
  return `connection-${userId}`;
}

interface AuctionInput {
  id: string;
  title: string;
  sellerUserId?: SampleUserId;
  description?: string | null;
  externalUrls?: string[];
  packageNames?: string[];
  components?: [criterion: Criterion, weight: number][];
  quantity?: number;
  /** 現在から開始・終了までの時間。過去は負の値とする。 */
  startsIn?: number;
  endsIn: number;
  status?: (typeof auction.$inferInsert)["status"];
  buyNowTicks?: number;
  extension?: { thresholdSeconds: number; durationSeconds: number; count: number };
  /** 入札した順に並べた、入札者・価格刻みの個数・希望数量。 */
  bids?: [userId: string, ticks: number, quantity?: number, bidType?: "MANUAL" | "AUTO"][];
  settlements?: SettlementInput[];
}

interface SettlementInput {
  id: string;
  status: (typeof settlement.$inferInsert)["status"];
  /** 即時購入の購入者と数量。終了時の精算では省く。 */
  purchase?: { userId: string; quantity: number };
  rejected?: {
    userId: SampleUserId;
    reason: "INSUFFICIENT_BALANCE" | "AUTHORIZATION_UNAVAILABLE";
  }[];
  /** 落札者がいないため、引き落としなしで終わった精算か。 */
  isWithoutDebit?: boolean;
}

/** 入力から、現在価格などの計算で決まる値をそろえた行を作る。 */
function createAuction(input: AuctionInput, now: number): SampleAuction {
  const {
    id,
    components = [[CRITERIA.contribution, 1]],
    quantity = 1,
    startsIn = -DAY,
    endsIn,
    status = "OPEN",
    buyNowTicks,
    extension,
    bids = [],
    settlements = [],
  } = input;
  const startsAt = now + startsIn;
  const endsAt = now + endsIn;
  const pointPackageComponents = components.map(([criterion, weight]) => ({
    evaluationCriterionId: criterion.id,
    weight,
    minimumUnit: criterion.minimumUnit,
    buyNowEnabled: criterion.buyNowEnabled,
    publicName: criterion.isPublic ? criterion.name : null,
  }));
  const bidRows = bids.map(([userId, ticks, bidQuantity = 1, bidType = "MANUAL"], index) => ({
    userId,
    row: {
      auctionId: id,
      pointsConnectionId: getPointsConnectionId(userId),
      bidType,
      quantity: bidQuantity,
      priceTickCount: new BigNumber(ticks),
      reachedSequence: index + 1,
      bidAt: new Date(
        startsAt + ((Math.min(endsAt, now) - startsAt) * (index + 1)) / (bids.length + 1),
      ),
    },
  }));
  const reservedQuantity = settlements
    .filter(({ status: settlementStatus }) => settlementStatus !== "FAILED_RESTORED")
    .reduce((total, { purchase }) => total + (purchase?.quantity ?? 0), 0);
  const buyNowPriceTickCount = buyNowTicks === undefined ? null : new BigNumber(buyNowTicks);
  const currentPriceTickCount = calculateCurrentPriceTickCount({
    rankedBids: rankBidders(bidRows.map(({ userId, row }) => ({ userId, ...row }))),
    remainingQuantity: quantity - reservedQuantity,
    buyNowPriceTickCount,
  });
  const settledAt = new Date(Math.min(endsAt, now) + MINUTE);
  return {
    auction: {
      id,
      sellerUserId: input.sellerUserId ?? "user-seller",
      providerId: "points-local",
      packageNames: input.packageNames ?? [],
      pointPackageComponents,
      title: input.title,
      description: input.description ?? null,
      externalUrls: input.externalUrls ?? [],
      quantity,
      startsAt: new Date(startsAt),
      endsAt: new Date(endsAt),
      buyNowPriceTickCount,
      currentPrice: currentPriceTickCount.times(calculatePackageTick(pointPackageComponents)),
      extensionThresholdSeconds: extension?.thresholdSeconds ?? null,
      extensionDurationSeconds: extension?.durationSeconds ?? null,
      maxExtensions: extension?.count ?? null,
      status,
      version: bids.length + settlements.length + 1,
      createdAt: new Date(Math.min(startsAt, now) - HOUR),
      updatedAt: new Date(Math.min(startsAt, now) - HOUR),
    },
    bids: bidRows.map(({ row }) => row),
    settlements: settlements.map((item) => ({
      id: item.id,
      auctionId: id,
      pointsConnectionId: item.purchase ? getPointsConnectionId(item.purchase.userId) : null,
      quantity: item.purchase?.quantity ?? null,
      idempotencyKey: `key-${item.id}`,
      status: item.status,
      sentAt: item.isWithoutDebit ? null : settledAt,
      debitedAt: item.status === "SETTLED" && !item.isWithoutDebit ? settledAt : null,
      rejectedUsers: item.rejected ?? [],
      nextAttemptAt: item.status === "DEBITING" ? new Date(now + NEVER) : null,
      createdAt: settledAt,
      updatedAt: settledAt,
    })),
  };
}

// --------------------------------------------------

const LONG_DESCRIPTION = `一点ずつ手作りしている棚です。🪵

- サイズ：幅60cm × 奥行30cm × 高さ90cm
- 材料：国産のヒノキ

Handmade in a small workshop. Ships within a week after the settlement.
${"長い説明文の折り返しと「続きを読む」の動作を確かめるための文章です。".repeat(30)}
https://example.com/${"very-long-path-without-any-break-".repeat(6)}`;

const BASIC_PACKAGE: AuctionInput["components"] = [
  [CRITERIA.contribution, 3],
  [CRITERIA.learning, 2],
];

/** 画面ごとの確認に使う、名前を付けたオークション。 */
function listNamedAuctions(): AuctionInput[] {
  return [
    {
      id: "auction-open",
      title: "手作りの棚（入札・自動入札・即決・延長あり）",
      description: LONG_DESCRIPTION,
      externalUrls: ["https://example.com/shelf", "https://example.com/workshop"],
      packageNames: ["基本パッケージ"],
      components: BASIC_PACKAGE,
      quantity: 3,
      endsIn: 3 * DAY,
      buyNowTicks: 100,
      extension: { thresholdSeconds: 300, durationSeconds: 300, count: 5 },
      bids: [
        ["user-long", 2, 1],
        ["user-bidder", 4, 2],
        ["user-rival", 6, 1],
        ["user-bidder", 7, 2, "AUTO"],
        ["user-poor", 5, 1],
      ],
    },
    {
      id: "auction-no-bids",
      title: "入札のない出品",
      quantity: 20,
      endsIn: 5 * DAY,
      buyNowTicks: 50,
    },
    {
      id: "auction-many-bids",
      title: "入札の多い人気の出品 🔥",
      quantity: 10,
      endsIn: 2 * DAY,
      buyNowTicks: 1000,
      bids: Array.from({ length: 160 }, (_, index) => [
        CROWD_USERS[index % CROWD_USERS.length]!.userId,
        10 + index,
        (index % 3) + 1,
        index % 4 === 0 ? "AUTO" : "MANUAL",
      ]),
    },
    ...[
      { minutes: 10, label: "10分" },
      { minutes: 60, label: "1時間" },
      { minutes: 180, label: "3時間" },
      { minutes: 480, label: "8時間" },
    ].map(({ minutes, label }): AuctionInput => ({
      id: `auction-ending-${minutes}m`,
      title: `見本を入れてから${label}で終了する出品`,
      endsIn: minutes * MINUTE,
      extension: { thresholdSeconds: 60, durationSeconds: 120, count: 3 },
      bids: [
        ["user-rival", 10],
        ["user-bidder", 12],
      ],
    })),
    {
      id: "auction-scheduled",
      title: "開始前の出品（編集・取消できる）",
      description: "開始までは、内容を編集できます。",
      packageNames: ["基本パッケージ"],
      components: BASIC_PACKAGE,
      quantity: 5,
      startsIn: 2 * DAY,
      endsIn: 7 * DAY,
      buyNowTicks: 40,
      status: "SCHEDULED",
      extension: { thresholdSeconds: 300, durationSeconds: 600, count: 3 },
    },
    {
      id: "auction-scheduled-soon",
      title: "見本を入れてから30分で開始する出品",
      startsIn: 30 * MINUTE,
      endsIn: 2 * DAY,
      status: "SCHEDULED",
    },
    {
      id: "auction-buy-now-pending",
      title: "即時購入の結果を待っている出品",
      quantity: 2,
      endsIn: 2 * DAY,
      buyNowTicks: 30,
      bids: [["user-rival", 10]],
      settlements: [
        {
          id: "settlement-buy-now-pending",
          status: "DEBITING",
          purchase: { userId: "user-bidder", quantity: 1 },
        },
      ],
    },
    {
      id: "auction-buy-now-partly-sold",
      title: "一部が即時購入で売れた出品（成立と不成立）",
      quantity: 5,
      endsIn: 4 * DAY,
      buyNowTicks: 60,
      bids: [["user-long", 20, 2]],
      settlements: [
        {
          id: "settlement-buy-now-settled",
          status: "SETTLED",
          purchase: { userId: "user-bidder", quantity: 2 },
        },
        {
          id: "settlement-buy-now-insufficient",
          status: "FAILED_RESTORED",
          purchase: { userId: "user-poor", quantity: 1 },
          rejected: [{ userId: "user-poor", reason: "INSUFFICIENT_BALANCE" }],
        },
        {
          id: "settlement-buy-now-unauthorized",
          status: "FAILED_RESTORED",
          purchase: { userId: "user-reauth", quantity: 1 },
          rejected: [{ userId: "user-reauth", reason: "AUTHORIZATION_UNAVAILABLE" }],
        },
      ],
    },
    {
      id: "auction-private-criterion",
      title: "非公開の評価軸を含む出品",
      sellerUserId: "user-rival",
      components: [
        [CRITERIA.contribution, 1],
        [CRITERIA.private, 1],
      ],
      endsIn: 6 * DAY,
      buyNowTicks: 25,
      bids: [["user-bidder", 3]],
    },
    {
      id: "auction-no-buy-now",
      title: "即決できない評価軸を含む出品",
      components: [
        [CRITERIA.contribution, 1],
        [CRITERIA.noBuyNow, 1],
      ],
      packageNames: ["即決できないパッケージ"],
      endsIn: 6 * DAY,
    },
    {
      id: "auction-inactive-criterion",
      title: "評価軸が停止した出品",
      components: [[CRITERIA.inactive, 1]],
      endsIn: 6 * DAY,
      buyNowTicks: 10,
    },
    {
      id: "auction-english",
      title:
        "Vintage Mechanical Keyboard — Hot-swappable, 75% layout, PBT keycaps & custom coiled cable",
      sellerUserId: "user-rival",
      description:
        "Lightly used. Includes the original box.\nQuestions? See https://example.com/keyboard",
      externalUrls: ["https://example.com/keyboard"],
      components: [
        [CRITERIA.long, 7],
        [CRITERIA.learning, 3],
      ],
      endsIn: 26 * HOUR,
      buyNowTicks: 5000,
      bids: [
        ["user-long", 700],
        ["user-bidder", 1234],
      ],
    },
    {
      id: "auction-long-text",
      title: `折り返しの確認${"とても長いタイトル".repeat(9)}🎉🎊`,
      sellerUserId: "user-long",
      description: LONG_DESCRIPTION,
      components: [[CRITERIA.long, 1]],
      quantity: 500,
      endsIn: 20 * DAY,
      buyNowTicks: 999_999_999,
      bids: [["user-bidder", 123_456_789, 500]],
    },
    {
      id: "auction-cancelled",
      title: "取り消された出品",
      status: "CANCELLED",
      endsIn: 3 * DAY,
      bids: [["user-bidder", 8]],
    },
    {
      id: "auction-settled",
      title: "落札者が2人いる終了した出品",
      packageNames: ["基本パッケージ"],
      components: BASIC_PACKAGE,
      quantity: 3,
      startsIn: -10 * DAY,
      endsIn: -3 * DAY,
      status: "CLOSING",
      bids: [
        ["user-long", 10, 1],
        ["user-rival", 14, 1],
        ["user-bidder", 20, 2],
        ["user-poor", 30, 1],
      ],
      settlements: [
        {
          id: "settlement-settled",
          status: "SETTLED",
          rejected: [{ userId: "user-poor", reason: "INSUFFICIENT_BALANCE" }],
        },
      ],
    },
    {
      id: "auction-debiting",
      title: "精算中の出品",
      startsIn: -5 * DAY,
      endsIn: -HOUR,
      status: "CLOSING",
      bids: [
        ["user-rival", 10],
        ["user-bidder", 15],
      ],
      settlements: [{ id: "settlement-debiting", status: "DEBITING" }],
    },
    {
      id: "auction-settlement-failed",
      title: "精算が失敗した出品",
      startsIn: -6 * DAY,
      endsIn: -2 * DAY,
      status: "CLOSING",
      bids: [
        ["user-rival", 10],
        ["user-bidder", 15],
      ],
      settlements: [{ id: "settlement-failed", status: "SETTLEMENT_FAILED" }],
    },
    {
      id: "auction-no-winner",
      title: "入札がないまま終了した出品",
      startsIn: -8 * DAY,
      endsIn: -4 * DAY,
      status: "CLOSING",
      settlements: [{ id: "settlement-no-winner", status: "SETTLED", isWithoutDebit: true }],
    },
    {
      id: "auction-sold-out",
      title: "即時購入で売り切れて終了した出品",
      sellerUserId: "user-rival",
      startsIn: -4 * DAY,
      endsIn: -DAY,
      status: "CLOSING",
      buyNowTicks: 40,
      bids: [["user-long", 10]],
      settlements: [
        {
          id: "settlement-sold-out",
          status: "SETTLED",
          purchase: { userId: "user-bidder", quantity: 1 },
        },
        { id: "settlement-sold-out-closing", status: "SETTLED", isWithoutDebit: true },
      ],
    },
  ];
}

/** 一覧と履歴のページ送りに使う、同じ形のオークション。 */
function listPagedAuctions(): AuctionInput[] {
  const open = Array.from({ length: 30 }, (_, index): AuctionInput => ({
    id: `auction-paged-open-${index + 1}`,
    title: `一覧のページ送り用の出品 ${index + 1}`,
    components: index % 2 ? BASIC_PACKAGE : undefined,
    endsIn: (8 + index) * DAY,
    bids: index % 2 ? [["user-bidder", index + 1]] : [],
  }));
  const settled = Array.from({ length: 25 }, (_, index): AuctionInput => ({
    id: `auction-paged-settled-${index + 1}`,
    title: `履歴のページ送り用の終了した出品 ${index + 1}`,
    startsIn: -(20 + index) * DAY,
    endsIn: -(12 + index) * DAY,
    status: "CLOSING",
    bids: [
      ["user-long", index + 1],
      ["user-bidder", index + 5],
    ],
    settlements: [{ id: `settlement-paged-${index + 1}`, status: "SETTLED" }],
  }));
  return [...open, ...settled];
}

/** すべての見本のオークションを、`now`からの相対の時刻で作る。 */
export function createSampleAuctions(now: number): SampleAuction[] {
  return [...listNamedAuctions(), ...listPagedAuctions()].map((input) => createAuction(input, now));
}
