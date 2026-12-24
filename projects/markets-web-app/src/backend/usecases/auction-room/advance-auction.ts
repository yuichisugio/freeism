import { nanoid } from "nanoid";

import { findNextAuctionStatus } from "../../domain/auction-status.ts";
import { calculateSettlementPlan } from "../../domain/settlement-plan.ts";
import type { AuctionEventPublisher } from "../ports/auction-event-publisher.ts";
import type {
  AuctionChange,
  AuctionRoomRepository,
  RoomAuction,
} from "../ports/auction-room-repository.ts";
import type { Metrics } from "../ports/metrics.ts";
import { createSettlementNotifications } from "./settlement-notifications.ts";

export interface AdvanceAuctionDependencies {
  rooms: AuctionRoomRepository;
  publisher: AuctionEventPublisher;
  metrics: Metrics;
}

/**
 * 時刻と残数量で決まる状態の変更を、変更がなくなるまで1つずつ確定し、最後の状態を返す。
 * 停止していた間に開始と終了の両方の時刻を過ぎていれば、開始してから終了する。
 * 終了では、終了時の精算も同じ原子処理で作る。
 * 入札などのコマンドも、状態を判定する前に呼ぶ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#状態
 */
export async function advanceAuction(
  dependencies: AdvanceAuctionDependencies,
  auctionId: string,
): Promise<RoomAuction> {
  const { rooms, publisher, metrics } = dependencies;
  for (;;) {
    const auction = await rooms.get(auctionId);
    const now = new Date();
    const status = findNextAuctionStatus(auction, now);
    if (!status) return auction;

    const nextVersion = auction.version + 1;
    const isCommitted = await rooms.commit(auction, {
      nextVersion,
      decidedAt: now,
      status,
      ...(status === "CLOSING" && (await createClosingSettlement(rooms, auction, now))),
    });
    // 開始前の編集か取消が先に確定していれば、読み直した状態から判定し直す。
    if (!isCommitted) continue;

    publisher.publish({
      auctionId,
      version: nextVersion,
      occurredAt: now,
      events: [{ eventType: "STATUS_CHANGED", status }],
    });
    recordDelay(metrics, auction, now);
  }
}

// --------------------------------------------------

/**
 * 終了時の精算と、出品者と入札者へ終了を知らせる通知を作る。
 * 落札者がいなければ、Pointsへ送らずに確定した精算とし、その結果も知らせる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#精算
 */
async function createClosingSettlement(
  rooms: AuctionRoomRepository,
  auction: RoomAuction,
  now: Date,
): Promise<Pick<AuctionChange, "newSettlement" | "notifications">> {
  const { id, sellerUserId, remainingQuantity } = auction;
  const bids = await rooms.listBids(id);
  const winners = calculateSettlementPlan({
    auction,
    target: { type: "CLOSING", bids, remainingQuantity },
    rejectedUsers: [],
  });
  const bidderUserIds = [...new Set(bids.map(({ userId }) => userId))];
  const settlementId = nanoid();
  const status = winners.length > 0 ? "DEBITING" : "SETTLED";
  return {
    newSettlement: {
      id: settlementId,
      purchase: null,
      idempotencyKey: nanoid(),
      status,
      nextAttemptAt: status === "DEBITING" ? now : null,
    },
    notifications: [
      { notificationType: "AUCTION_CLOSED", recipientUserIds: [sellerUserId, ...bidderUserIds] },
      ...(status === "DEBITING"
        ? []
        : createSettlementNotifications({
            settlementId,
            status,
            sellerUserId,
            buyerUserId: null,
            winnerUserIds: [],
            bidderUserIds,
          })),
    ],
  };
}

/**
 * 予定の時刻から、開始か終了を確定するまでの遅れを記録する。
 * 売り切れによる終了には、遅れがない。
 */
function recordDelay(metrics: Metrics, { status, startsAt, endsAt }: RoomAuction, now: Date) {
  const isOpening = status === "SCHEDULED";
  const dueAt = isOpening ? startsAt : endsAt;
  metrics.record({
    event: isOpening ? "AUCTION_START_DELAY" : "AUCTION_CLOSE_DELAY",
    delaySeconds: Math.max(0, now.getTime() - dueAt.getTime()) / 1000,
  });
}
