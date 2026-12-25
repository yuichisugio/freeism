export type AuctionStatus = "SCHEDULED" | "OPEN" | "CLOSING" | "CANCELLED";

/** 状態の判定に使うオークションの項目。 */
interface AuctionState {
  status: AuctionStatus;
  startsAt: Date;
  endsAt: Date;
  /** 即時購入の分を除いた販売数量。 */
  remainingQuantity: number;
  /** 即時購入の結果を待っているか。 */
  buyNowPending: boolean;
}

type EditRejection = "AUCTION_CANCELLED" | "AUCTION_ALREADY_STARTED";
type BiddingRejection = "AUCTION_NOT_OPEN" | "BUY_NOW_PENDING";

/**
 * 時刻と残数量から、オークションを次に進める状態を求める。
 * 進めない場合は`null`を返す。
 *
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md 状態
 */
export function findNextAuctionStatus(
  { status, startsAt, endsAt, remainingQuantity, buyNowPending }: AuctionState,
  now: Date,
): AuctionStatus | null {
  if (status === "SCHEDULED" && now >= startsAt) return "OPEN";
  if (status === "OPEN" && !buyNowPending && (now >= endsAt || remainingQuantity === 0)) {
    return "CLOSING";
  }
  return null;
}

/**
 * 時刻の到来で、オークションの状態か精算を進める次の時刻を求める。
 * 時刻では進まない場合は`null`を返す。
 * 終了時刻を過ぎて即時購入の結果を待つ間は、精算の次の試行時刻だけで決まる。
 */
export function findNextTransitionTime(
  {
    status,
    startsAt,
    endsAt,
    buyNowPending,
    nextAttemptAt,
  }: Omit<AuctionState, "remainingQuantity"> & {
    /** 結果が確定していない精算の、次の試行時刻。 */
    nextAttemptAt: Date | null;
  },
  now: Date,
): Date | null {
  if (status === "SCHEDULED") return startsAt;
  const isClosable = status === "OPEN" && (!buyNowPending || now < endsAt);
  if (!isClosable) return nextAttemptAt;
  return nextAttemptAt && nextAttemptAt < endsAt ? nextAttemptAt : endsAt;
}

/**
 * 入札・自動入札の設定と取消・即時購入を、オークションの状態から受け付けられない理由を求める。
 * 受け付けられる場合は`null`を返す。
 */
export function findBiddingRejection(
  { status, endsAt, buyNowPending }: Pick<AuctionState, "status" | "endsAt" | "buyNowPending">,
  now: Date,
): BiddingRejection | null {
  if (status !== "OPEN" || now >= endsAt) return "AUCTION_NOT_OPEN";
  return buyNowPending ? "BUY_NOW_PENDING" : null;
}

/**
 * 作成者がオークションを編集できない理由を求める。
 * 編集できる場合は`null`を返す。
 */
export function findEditRejection(
  { status, startsAt }: Pick<AuctionState, "status" | "startsAt">,
  now: Date,
): EditRejection | null {
  if (status === "CANCELLED") return "AUCTION_CANCELLED";
  return status !== "SCHEDULED" || now >= startsAt ? "AUCTION_ALREADY_STARTED" : null;
}

/**
 * オークションを取り消せない理由を求める。
 * 取り消せる場合は`null`を返す。
 *
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md 出品の取消API
 */
export function findCancellationRejection(
  auction: Pick<AuctionState, "status" | "startsAt" | "endsAt" | "buyNowPending">,
  operator: { isSeller: boolean; isAppAdmin: boolean },
  now: Date,
): EditRejection | BiddingRejection | "PERMISSION_DENIED" | null {
  if (!operator.isSeller && !operator.isAppAdmin) return "PERMISSION_DENIED";
  if (!operator.isAppAdmin) return findEditRejection(auction, now);
  if (auction.status === "CANCELLED") return "AUCTION_CANCELLED";
  if (auction.status === "CLOSING" || now >= auction.endsAt) return "AUCTION_NOT_OPEN";
  return auction.buyNowPending ? "BUY_NOW_PENDING" : null;
}
