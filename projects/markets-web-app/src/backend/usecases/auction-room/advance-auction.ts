import { findNextAuctionStatus } from "../../domain/auction-status.ts";
import type { AuctionEventPublisher } from "../ports/auction-event-publisher.ts";
import type {
  AuctionNotification,
  AuctionRoomRepository,
  RoomAuction,
} from "../ports/auction-room-repository.ts";
import type { Metrics } from "../ports/metrics.ts";

export interface AdvanceAuctionDependencies {
  rooms: AuctionRoomRepository;
  publisher: AuctionEventPublisher;
  metrics: Metrics;
}

/**
 * 時刻と残数量で決まる状態の変更を、変更がなくなるまで1つずつ確定し、最後の状態を返す。
 * 停止していた間に開始と終了の両方の時刻を過ぎていれば、開始してから終了する。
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
      notifications: status === "CLOSING" ? [await createClosedNotification(rooms, auction)] : [],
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

/** 出品者と入札者へ、終了を知らせる通知を作る。 */
async function createClosedNotification(
  rooms: AuctionRoomRepository,
  { id, sellerUserId }: RoomAuction,
): Promise<AuctionNotification> {
  const { bidders } = await rooms.getStandings(id);
  return {
    notificationType: "AUCTION_CLOSED",
    recipientUserIds: [sellerUserId, ...bidders.map(({ userId }) => userId)],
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
