import type BigNumber from "bignumber.js";

import type { AuctionStatus } from "../../domain/auction-status.ts";
import type { AutoBid, NewBid } from "../../domain/auto-bid.ts";
import type { Bid } from "../../domain/bid-standings.ts";
import type { SettlementStatus } from "../../domain/buy-now.ts";
import type { StoredAuction } from "./auction-repository.ts";
import type { IdempotencyRecord } from "./idempotency-result-repository.ts";

/** 即時購入の精算が確保している数量と、その購入者。 */
export interface BuyNowSettlement {
  buyerUserId: string;
  pointsConnectionId: string;
  quantity: number;
  status: SettlementStatus;
}

/** 状態を進めるのに使う、オークションの現在の状態。 */
export interface RoomAuction extends StoredAuction {
  extensionCount: number;
  buyNowSettlements: BuyNowSettlement[];
  /** 即時購入の分を除いた販売数量。 */
  remainingQuantity: number;
  /** 即時購入の結果を待っているか。 */
  buyNowPending: boolean;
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
 * オークションを対象とする自動通知。
 * 退会済みの宛先には送らない。
 */
export interface AuctionNotification {
  /** `BID_OUTBID`は、本人の未読の通知があれば、新しく作らずに受信日時を更新する。 */
  notificationType:
    | "BID_OUTBID"
    | "AUTO_BID_LIMIT_REACHED"
    | "AUCTION_CLOSED"
    | "AUCTION_CANCELLED";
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
}

/** AuctionRoomの待ち行列の中で行う、オークションの読み書き。 */
export interface AuctionRoomRepository {
  /** 存在を確かめたオークションの、現在の状態を読む。 */
  get(auctionId: string): Promise<RoomAuction>;
  getStandings(auctionId: string): Promise<BidStandings>;
  /** 連携が本人のもので、オークションの接続先と同じで、有効なら、本人の表示名を返す。 */
  findPayerName(payer: Payer): Promise<string | undefined>;
  /**
   * 変更の全部を1つの原子処理で保存する。
   * 読んだときから`version`が変わったか、`payer`の連携が無効になっていれば、何も保存せずに`false`を返す。
   */
  commit(
    current: Pick<RoomAuction, "id" | "version" | "status">,
    change: AuctionChange,
  ): Promise<boolean>;
}
