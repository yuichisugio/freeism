import type BigNumber from "bignumber.js";

import type { Bid } from "../../domain/bid-standings.ts";
import type { PointPackageComponent } from "../../domain/point-package-components.ts";
import type { RejectedUser, SettlementStatus } from "../../domain/settlement-plan.ts";
import type { Page } from "./page.ts";

/** 出品者・落札者・購入者の、当事者に見せる項目。 */
export interface SettlementUser {
  userId: string;
  name: string;
}

/** 精算と、表示に使うオークションの記録。 */
export interface SettlementRecord {
  settlementId: string;
  auctionId: string;
  auctionTitle: string;
  status: SettlementStatus;
  debitedAt: Date | null;
  rejectedUsers: RejectedUser[];
  seller: SettlementUser;
  auctionQuantity: number;
  buyNowPriceTickCount: BigNumber | null;
  pointPackageComponents: PointPackageComponent[];
  /** 即時購入の内容。終了時の精算では`null`とする。 */
  purchase: { buyer: SettlementUser; pointsConnectionId: string; quantity: number } | null;
}

/** 終了時の精算の落札者を求めるのに使う記録。 */
export interface ClosingRecord {
  /** オークションの入札の全件。`reachedSequence`の昇順に並べる。 */
  bids: (Bid & { pointsConnectionId: string })[];
  bidders: SettlementUser[];
  buyNowSettlements: { quantity: number; status: SettlementStatus }[];
}

/** 出品者か落札者が付けた評価。 */
export interface TradeReview {
  winnerUserId: string;
  reviewerUserId: string;
  rating: number;
  comment: string;
}

/** 当事者に表示する精算の読み取り。 */
export interface SettlementViewRepository {
  /** 存在しない精算では`undefined`を返す。 */
  find(settlementId: string): Promise<SettlementRecord | undefined>;
  /**
   * 利用者が当事者になる精算を、作成日時の新しい順に返す。
   * 出品したオークションのすべての精算、入札したオークションの終了時の精算、購入した即時購入の精算を対象とする。
   */
  listByParticipant(userId: string, page: number): Promise<Page<SettlementRecord>>;
  /**
   * オークションの確定した精算のうち、終了時の精算と利用者の即時購入を、落札日時の新しい順に返す。
   * 終了時の精算は、利用者が落札したかによらず返す。
   */
  listSettledCandidates(auctionId: string, userId: string): Promise<SettlementRecord[]>;
  /** 終了したオークションの、入札・入札者・即時購入を返す。 */
  getClosing(auctionId: string): Promise<ClosingRecord>;
  /** 精算に付いた、全落札者分の評価を返す。 */
  listReviews(settlementId: string): Promise<TradeReview[]>;
}
