import type BigNumber from "bignumber.js";

import type { AuctionStatus } from "../../domain/auction-status.ts";
import type { Bid } from "../../domain/bid-standings.ts";
import type { SettlementStatus } from "../../domain/settlement-plan.ts";
import type { Page } from "./page.ts";

/** 出品者と入札者の、公開する項目。 */
interface AuctionUser {
  userId: string;
  name: string;
}

/** 展開後の評価軸。非公開の評価軸の`name`は`null`とする。 */
interface AuctionComponent {
  evaluationCriterionId: string;
  name: string | null;
  weight: number;
}

/** 一覧の1件。 */
export interface AuctionSummary {
  auctionId: string;
  title: string;
  descriptionSummary: string | null;
  seller: AuctionUser;
  status: AuctionStatus;
  startsAt: Date;
  endsAt: Date;
  quantity: number;
  components: AuctionComponent[];
  currentPrice: BigNumber;
  hasBuyNowPrice: boolean;
  /** 本人のウォッチリストにあるか。ログインしていなければ`null`とする。 */
  isWatched: boolean | null;
}

/** 入札履歴の1件。価格刻みを求められるように、評価軸の最小単位を加える。 */
export interface BidAuctionRecord extends AuctionSummary {
  components: (AuctionComponent & { minimumUnit: string })[];
  /** 本人の現在の入札。 */
  myBid: Pick<Bid, "priceTickCount" | "quantity">;
}

/** 一覧の検索条件。空の配列と、指定のない項目では絞り込まない。 */
export interface AuctionFilter {
  /** タイトル・説明・オークションID・出品者の表示名のどれかに含まれる文字列。 */
  q?: string;
  statuses: readonly AuctionStatus[];
  startsFrom?: Date;
  startsTo?: Date;
  endsFrom?: Date;
  endsTo?: Date;
  /** どれか1つを含むオークションに絞る評価軸。 */
  evaluationCriterionIds: readonly string[];
  currentPriceMin?: BigNumber;
  currentPriceMax?: BigNumber;
  /** 閲覧者のウォッチリストに絞るか。 */
  watchedOnly: boolean;
}

/** 入札者1人の現在の入札。 */
export interface BidderRecord extends Bid, AuctionUser {
  /** 固定した支払名義。本人だけに返す。 */
  pointsConnectionId: string;
}

/** 詳細を求めるのに使う、1件のオークションの同じ時点の記録。 */
export interface AuctionRecord {
  auctionId: string;
  title: string;
  description: string | null;
  externalUrls: string[];
  seller: AuctionUser;
  providerId: string;
  status: AuctionStatus;
  version: number;
  startsAt: Date;
  endsAt: Date;
  extensionThresholdSeconds: number | null;
  extensionDurationSeconds: number | null;
  maxExtensions: number | null;
  extensionCount: number;
  packageNames: string[];
  components: (AuctionComponent & { minimumUnit: string })[];
  currentPrice: BigNumber;
  buyNowPriceTickCount: BigNumber | null;
  quantity: number;
  /** 入札者ごとの現在の入札。順序は決めない。 */
  bidders: BidderRecord[];
  buyNowSettlements: {
    buyerUserId: string;
    pointsConnectionId: string;
    quantity: number;
    status: SettlementStatus;
  }[];
  /** 閲覧者の自動入札の上限。設定していなければ`null`とする。 */
  viewerAutoBidMaxTickCount: BigNumber | null;
  isWatchedByViewer: boolean;
}

/** 入札履歴の1件。 */
export interface BidHistoryItem extends Bid, AuctionUser {
  bidType: "MANUAL" | "AUTO";
  bidAt: Date;
}

/** 公開するオークションの読み取り。閲覧者がログインしていなければ、`viewerUserId`を`null`とする。 */
export interface AuctionViewRepository {
  /** 条件に合うオークションを、作成日時の新しい順に返す。 */
  list(query: {
    filter: AuctionFilter;
    page: number;
    viewerUserId: string | null;
  }): Promise<Page<AuctionSummary>>;
  /** 利用者が出品したオークションを、作成日時の新しい順に返す。 */
  listCreatedBy(userId: string, page: number): Promise<Page<AuctionSummary>>;
  /** 利用者が入札したオークションを、その利用者の最新の入札日時の新しい順に返す。 */
  listBidBy(userId: string, page: number): Promise<Page<BidAuctionRecord>>;
  /** 存在しないオークションでは`undefined`を返す。 */
  find(auctionId: string, viewerUserId: string | null): Promise<AuctionRecord | undefined>;
  /** 入札を新しい順に返す。存在しないオークションでは`undefined`を返す。 */
  listBids(auctionId: string, page: number): Promise<Page<BidHistoryItem> | undefined>;
}
