import type { RejectedUser, SettlementStatus } from "./settlement-plan.ts";

interface SettlementAccess<Winner> {
  /** 閲覧者が精算を取得できるか。 */
  canView: boolean;
  /** 閲覧者に見せてよい落札者。 */
  visibleWinners: Winner[];
}

/**
 * 閲覧者が精算を取得できるかと、見せてよい落札者を求める。
 * 出品者には確定した全員分を、落札者・購入者には本人の分だけを見せる。
 *
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md 精算の画面とAPI
 */
export function decideSettlementAccess<Winner extends { userId: string }>({
  settlement: { status, sellerUserId, buyerUserId },
  winners,
  viewerUserId,
}: {
  settlement: {
    status: SettlementStatus;
    sellerUserId: string;
    /** 即時購入の購入者。終了時の精算では`null`とする。 */
    buyerUserId: string | null;
  };
  /** 確定した落札者か、失敗で終わった精算で最後に計算した落札者。 */
  winners: readonly Winner[];
  viewerUserId: string;
}): SettlementAccess<Winner> {
  if (viewerUserId === sellerUserId) {
    return { canView: true, visibleWinners: status === "SETTLED" ? [...winners] : [] };
  }
  const visibleWinners = winners.filter(({ userId }) => userId === viewerUserId);
  return { canView: viewerUserId === buyerUserId || visibleWinners.length > 0, visibleWinners };
}

/**
 * 利用者が落札者・購入者から除かれた理由を求める。
 * 結果が確定していない間と、除かれていなければ`null`を返す。
 */
export function findRejectionReason(
  { status, rejectedUsers }: { status: SettlementStatus; rejectedUsers: readonly RejectedUser[] },
  userId: string,
): RejectedUser["reason"] | null {
  if (status === "DEBITING") return null;
  return rejectedUsers.find((rejected) => rejected.userId === userId)?.reason ?? null;
}
