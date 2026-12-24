/** 本人が送った入札。 */
export interface BidRequest {
  auctionId: string;
  userId: string;
  idempotencyKey: string;
  /**
   * 支払いに使うPoints連携。
   * 支払名義を固定した後は省ける。
   */
  pointsConnectionId?: string;
  quantity: number;
  /** 手動の価格が、価格刻み何個分に当たるか。 */
  priceTickCount?: string;
  /** 自動入札の上限が、価格刻み何個分に当たるか。 */
  autoBidMaxTickCount?: string;
}

/** 本人が送った即時購入。 */
export interface BuyNowRequest {
  auctionId: string;
  userId: string;
  idempotencyKey: string;
  /** 条件は`BidRequest`と同じとする。 */
  pointsConnectionId?: string;
  quantity: number;
}

/** 受理した入札の結果。 */
export interface AcceptedBid {
  version: number;
  /** 自動入札の計算後の、本人の現在の入札額。 */
  acceptedPriceTickCount: string;
  quantity: number;
}

/**
 * オークションごとに1つの、入札・開始・終了を順番に処理するAuctionRoomの呼び出し。
 * 業務の拒否は`UseCaseError`で返す。
 * AuctionRoomを名前で作るため、`auctionId`には、存在を確かめたオークションのIDだけを渡す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
 */
export interface AuctionRooms {
  placeBid(request: BidRequest): Promise<AcceptedBid>;
  /** 即時購入の全数量を確保し、結果を確かめる精算のIDを返す。 */
  buyAuction(request: BuyNowRequest): Promise<{ settlementId: string }>;
  /**
   * 本人の自動入札の上限を消す。
   * 設定がなければ何もしない。
   */
  deleteAutoBid(request: { auctionId: string; userId: string }): Promise<void>;
  /** 管理者として、開催中のオークションを取り消す。 */
  cancelOpenAuction(auctionId: string): Promise<{ auctionId: string; version: number }>;
  /** D1の現在の状態から、期限の来た状態の変更を進め、次に起きる時刻を設定し直す。 */
  wake(auctionId: string): Promise<void>;
  /** WebSocketの接続の要求を渡し、`101`の応答を受け取る。 */
  connect(auctionId: string, request: Request): Promise<Response>;
  /**
   * 開始前のオークションの作成か編集を確定したことを知らせる。
   * 知らせの失敗は5分ごとのCronが補うため、例外にしない。
   */
  notifyScheduled(auctionId: string): Promise<void>;
  /**
   * 開始前のオークションの取消を確定したことを知らせ、購読者へ配信する。
   * 失敗しても、例外にしない。
   */
  notifyCancelled(auctionId: string): Promise<void>;
}

/** 応答を返した後も、始めた処理を最後まで続ける。 */
export type WaitUntil = (task: Promise<void>) => void;
