import type BigNumber from "bignumber.js";

import { decideSettlementAccess } from "../domain/settlement-access.ts";
import { describeNotificationTarget } from "./notification-detail.ts";
import type {
  NotificationRecord,
  NotificationRepository,
} from "./ports/notification-repository.ts";
import type { PointsProvider } from "./ports/points-provider.ts";
import type { SettlementViewRepository } from "./ports/settlement-view-repository.ts";
import { listSettlementWinners } from "./settlement-winners.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * 本人の通知を1件、価格・数量とお知らせの本文を加えて返す。
 * 取得だけでは既読にしない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 */
export async function getNotification(
  dependencies: {
    notifications: NotificationRepository;
    pointsProviders: readonly PointsProvider[];
    settlementViews: SettlementViewRepository;
  },
  { userId, notificationId }: { userId: string; notificationId: string },
) {
  const record = await dependencies.notifications.find(userId, notificationId);
  if (!record) throw new UseCaseError("RESOURCE_NOT_FOUND");
  const { auction, providerId, ...notification } = record;
  const names = describeNotificationTarget({ auction, providerId }, dependencies.pointsProviders);
  return {
    ...notification,
    detail: names && { ...names, ...(await findTradeTerms(dependencies, record, userId)) },
  };
}

// --------------------------------------------------

/** 1件の取得だけで返す、価格と数量。 */
interface TradeTerms {
  currentPrice?: BigNumber;
  quantity?: number;
  unitPrice?: BigNumber;
}

/** 通知の種類に応じて、対象の現在価格か、落札・購入した数量と1個当たりの価格を求める。 */
async function findTradeTerms(
  dependencies: { settlementViews: SettlementViewRepository },
  { notificationType, auction, target }: NotificationRecord,
  userId: string,
): Promise<TradeTerms> {
  switch (notificationType) {
    case "BID_OUTBID":
      return { currentPrice: auction!.currentPrice };
    case "AUCTION_WON":
    case "BUY_NOW_SETTLED":
      return findVisibleTrade(dependencies, target!.settlementId!, userId);
    default:
      return {};
  }
}

/**
 * 本人が見られる落札・購入の、数量と1個当たりの価格を求める。
 * 通知を持つことは対象を見る権限にならないため、精算の画面と同じ条件で絞る。
 */
async function findVisibleTrade(
  dependencies: { settlementViews: SettlementViewRepository },
  settlementId: string,
  userId: string,
): Promise<TradeTerms> {
  const settlement = (await dependencies.settlementViews.find(settlementId))!;
  const { visibleWinners } = decideSettlementAccess({
    settlement: {
      status: settlement.status,
      sellerUserId: settlement.seller.userId,
      buyerUserId: settlement.purchase && settlement.purchase.buyer.userId,
    },
    winners: await listSettlementWinners(dependencies, settlement),
    viewerUserId: userId,
  });
  const [trade] = visibleWinners;
  return trade ? { quantity: trade.quantity, unitPrice: trade.unitPrice } : {};
}
