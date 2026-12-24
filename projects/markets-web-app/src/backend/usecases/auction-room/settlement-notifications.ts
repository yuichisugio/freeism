import type { SettlementStatus } from "../../domain/settlement-plan.ts";
import type { AuctionNotification } from "../ports/auction-room-repository.ts";

/**
 * 確定した精算の結果を、出品者・落札者か購入者・ほかの入札者へ知らせる通知を作る。
 * 精算の画面を開ける人には精算を、ほかの入札者にはオークションを対象とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知する出来事と送信先
 */
export function createSettlementNotifications({
  settlementId,
  status,
  sellerUserId,
  buyerUserId,
  winnerUserIds,
  bidderUserIds,
}: {
  settlementId: string;
  status: Exclude<SettlementStatus, "DEBITING">;
  sellerUserId: string;
  /** 即時購入の購入者。終了時の精算では`null`とする。 */
  buyerUserId: string | null;
  /** 終了時の精算で、最後に計算した落札者。 */
  winnerUserIds: readonly string[];
  /** 終了時の精算の対象の、全入札者。 */
  bidderUserIds: readonly string[];
}): AuctionNotification[] {
  if (buyerUserId !== null) {
    const parties = [buyerUserId, sellerUserId];
    switch (status) {
      case "SETTLED":
        return [{ notificationType: "BUY_NOW_SETTLED", settlementId, recipientUserIds: parties }];
      case "SETTLEMENT_FAILED":
        return [{ notificationType: "SETTLEMENT_FAILED", settlementId, recipientUserIds: parties }];
      case "FAILED_RESTORED":
        return [
          { notificationType: "BUY_NOW_FAILED", settlementId, recipientUserIds: [buyerUserId] },
        ];
    }
  }

  const winners = new Set(winnerUserIds);
  const otherUserIds = bidderUserIds.filter((userId) => !winners.has(userId));
  if (status === "SETTLED") {
    return [
      { notificationType: "AUCTION_SETTLED", settlementId, recipientUserIds: [sellerUserId] },
      { notificationType: "AUCTION_WON", settlementId, recipientUserIds: winnerUserIds },
      { notificationType: "AUCTION_LOST", recipientUserIds: otherUserIds },
    ];
  }
  if (status === "SETTLEMENT_FAILED") {
    return [
      {
        notificationType: "SETTLEMENT_FAILED",
        settlementId,
        recipientUserIds: [sellerUserId, ...winnerUserIds],
      },
      { notificationType: "SETTLEMENT_FAILED", recipientUserIds: otherUserIds },
    ];
  }
  return [];
}
