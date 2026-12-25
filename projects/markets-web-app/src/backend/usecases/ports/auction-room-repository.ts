import type BigNumber from "bignumber.js";

import type { AuctionStatus } from "../../domain/auction-status.ts";
import type { AutoBid, NewBid } from "../../domain/auto-bid.ts";
import type { Bid } from "../../domain/bid-standings.ts";
import type { RejectedUser, SettlementStatus } from "../../domain/settlement-plan.ts";
import type { StoredAuction } from "./auction-repository.ts";
import type { IdempotencyRecord } from "./idempotency-result-repository.ts";

/** 即時購入の精算が確保している数量と、その購入者。 */
export interface BuyNowSettlement {
  buyerUserId: string;
  pointsConnectionId: string;
  quantity: number;
  status: SettlementStatus;
}

/** 即時購入の購入者・固定した支払名義・確保した数量。 */
export type Purchase = Omit<BuyNowSettlement, "status">;

/** 結果が確定していない精算。 */
export interface PendingSettlement {
  id: string;
  /** 終了時の精算では`null`とする。 */
  purchase: Purchase | null;
  /** 現在の要求の`Idempotency-Key`。 */
  idempotencyKey: string;
  /**
   * 現在の要求を最初に送り始めた日時。
   * 値があれば、以前の送信の結果は分からない。
   */
  sentAt: Date | null;
  rejectedUsers: RejectedUser[];
  nextAttemptAt: Date | null;
  createdAt: Date;
}

/** 精算の行のうち、段を進めるたびに保存する項目。 */
export interface SettlementProgress extends Pick<
  PendingSettlement,
  "idempotencyKey" | "sentAt" | "rejectedUsers" | "nextAttemptAt"
> {
  status: SettlementStatus;
  /** 引き落としの日時。成功して確定するまで`null`とする。 */
  debitedAt: Date | null;
}

/** 状態を進めるのに使う、オークションの現在の状態。 */
export interface RoomAuction extends StoredAuction {
  extensionCount: number;
  buyNowSettlements: BuyNowSettlement[];
  /** 即時購入の分を除いた販売数量。 */
  remainingQuantity: number;
  /** 即時購入の結果を待っているか。 */
  buyNowPending: boolean;
  /**
   * 結果が確定していない精算。
   * 即時購入の結果を待つ間は終了しないため、同時に2件にならない。
   */
  pendingSettlement: PendingSettlement | null;
}

/** 入札者と、固定した支払名義。 */
export interface Bidder {
  userId: string;
  name: string;
  pointsConnectionId: string;
}

/** 順位と自動入札の計算に使う、現在の入札と自動入札の設定。 */
export interface BidStandings {
  bidders: Bidder[];
  /**
   * 入札者ごとの、現在の額と数量へ初めて到達した入札と、一番新しい入札。
   * 額も数量も下がらないため、順位はこれだけで決まる。
   * `reachedSequence`の昇順に並べ、最後の要素をオークションの一番新しい入札とする。
   */
  bids: Bid[];
  autoBids: AutoBid[];
}

/** 入札の支払いに使う連携と、満たすべき本人と接続先。 */
export interface Payer {
  userId: string;
  pointsConnectionId: string;
  /** オークションの接続先。 */
  providerId: string;
}

/**
 * オークションか精算を対象とする自動通知。
 * 退会済みの宛先には送らない。
 */
export interface AuctionNotification {
  /** `BID_OUTBID`は、本人の未読の通知があれば、新しく作らずに受信日時を更新する。 */
  notificationType:
    | "BID_OUTBID"
    | "AUTO_BID_LIMIT_REACHED"
    | "AUCTION_CLOSED"
    | "AUCTION_CANCELLED"
    | "AUCTION_WON"
    | "AUCTION_LOST"
    | "AUCTION_SETTLED"
    | "SETTLEMENT_FAILED"
    | "BUY_NOW_SETTLED"
    | "BUY_NOW_FAILED";
  /**
   * 対象の精算。
   * 省くと、オークションを対象とする。
   */
  settlementId?: string;
  recipientUserIds: readonly string[];
}

/** 1つの原子処理で確定する、オークションの変更。 */
export interface AuctionChange {
  /**
   * 確定した後の`version`。
   * 公開する変更がなければ、今の値のままとする。
   */
  nextVersion: number;
  /**
   * 変更を決めた日時。
   * 入札日時と通知の受信日時にも使う。
   */
  decidedAt: Date;
  status?: AuctionStatus;
  currentPrice?: BigNumber;
  extension?: { endsAt: Date; extensionCount: number };
  newBids?: readonly (NewBid & { pointsConnectionId: string })[];
  /**
   * 自動入札の上限の設定。
   * 取消では、上限を`null`とする。
   */
  autoBid?: { userId: string; autoBidMaxTickCount: BigNumber | null };
  notifications?: readonly AuctionNotification[];
  /** 確定の時点でも連携が有効なことを確かめる、入札の支払名義。 */
  payer?: Payer;
  idempotencyRecord?: IdempotencyRecord;
  /** 新しく作る精算。作成日時は`decidedAt`とする。 */
  newSettlement?: Pick<
    PendingSettlement,
    "id" | "purchase" | "idempotencyKey" | "nextAttemptAt"
  > & {
    status: SettlementStatus;
  };
  /**
   * 進める精算。
   * `current`の要求と次の試行時刻が、保存済みの値から変わっていないことを確かめる。
   */
  settlement?: { current: PendingSettlement; next: SettlementProgress };
}

/** AuctionRoomの待ち行列の中で行う、オークションの読み書き。 */
export interface AuctionRoomRepository {
  /** 存在を確かめたオークションの、現在の状態を読む。 */
  get(auctionId: string): Promise<RoomAuction>;
  getStandings(auctionId: string): Promise<BidStandings>;
  /**
   * オークションの入札の全件を、`reachedSequence`の昇順で読む。
   * 途中の額へ到達した順で決まる、落札価格の計算に使う。
   */
  listBids(auctionId: string): Promise<(Bid & { pointsConnectionId: string })[]>;
  /** 連携が本人のもので、オークションの接続先と同じで、有効なら、本人の表示名を返す。 */
  findPayerName(payer: Payer): Promise<string | undefined>;
  /**
   * 変更の全部を1つの原子処理で保存する。
   * 読んだときから`version`か`settlement`が変わったか、`payer`の連携が無効になっていれば、何も保存せずに`false`を返す。
   */
  commit(
    current: Pick<RoomAuction, "id" | "version" | "status">,
    change: AuctionChange,
  ): Promise<boolean>;
}
