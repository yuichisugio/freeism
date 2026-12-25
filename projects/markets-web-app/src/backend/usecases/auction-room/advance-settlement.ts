import { calculateAutoBids } from "../../domain/auto-bid.ts";
import { rankBidders } from "../../domain/bid-standings.ts";
import { type SettlementTarget, calculateSettlementPlan } from "../../domain/settlement-plan.ts";
import type { AuctionEventData } from "../ports/auction-event-publisher.ts";
import type {
  AuctionChange,
  AuctionRoomRepository,
  PendingSettlement,
  Purchase,
  RoomAuction,
  SettlementProgress,
} from "../ports/auction-room-repository.ts";
import type { Logger, OperationOutcome } from "../ports/logger.ts";
import type {
  DebitPreparation,
  DebitResult,
  SettlementGateway,
} from "../ports/settlement-gateway.ts";
import { type AdvanceAuctionDependencies, advanceAuction } from "./advance-auction.ts";
import {
  type SettlementRound,
  decideAfterDebit,
  decideAfterPreparation,
  decideSending,
  expireSettlement,
} from "./decide-settlement.ts";
import { describeAllocationChange } from "./new-bids.ts";
import { createSettlementNotifications } from "./settlement-notifications.ts";

/** 作成からこの時間が過ぎても結果が確定していない精算を、停滞として記録する。 */
const STALLED_AFTER_MS = 10 * 60 * 1000;

interface AdvanceSettlementDependencies extends AdvanceAuctionDependencies {
  settlements: SettlementGateway;
  logger: Logger;
  /** 入札などのコマンドと重ならないように、待ち行列で実行する。 */
  runExclusively: <Result>(task: () => Promise<Result>) => Promise<Result>;
}

/** 読んだ時点の状態で進める、1回分の精算。 */
interface ActiveRound extends SettlementRound {
  auction: RoomAuction;
  /** 終了時の精算の対象の、全入札者。 */
  bidderUserIds: string[];
}

/**
 * 期限の来た状態の変更を進めてから、試行時刻の来た精算を1段だけ進める。
 * 1段は「読んで決める」「Pointsへ要求する」「保存する」からなり、Pointsを待つ間は待ち行列を空ける。
 * 保存では、読んだときから精算が変わっていないことを確かめる。
 * 同じオークションでは、同時に1つだけ呼ぶ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#精算
 */
export async function advanceSettlement(
  dependencies: AdvanceSettlementDependencies,
  auctionId: string,
): Promise<void> {
  const { settlements, runExclusively } = dependencies;
  const round = await runExclusively(() => startRound(dependencies, auctionId));
  if (!round) return;

  const { settlement } = round;
  const winners = round.calculatePlan(settlement.rejectedUsers);
  const startedAt = Date.now();
  const save = (current: PendingSettlement, next: SettlementProgress) =>
    runExclusively(() => saveProgress(dependencies, round, { current, next }));

  const { idempotencyKey } = settlement;
  const preparation = await settlements.prepare({ idempotencyKey, winners });
  if (preparation.outcome !== "READY") {
    const next = decideAfterPreparation(round, { preparation, now: new Date() });
    await save(settlement, next);
    recordAttempt(dependencies, settlement, { attempt: preparation, next, startedAt });
    return;
  }

  const { canSend, progress } = decideSending(settlement, new Date());
  if (!(await save(settlement, progress)) || !canSend) return;
  const result = await preparation.debit.send();
  const next = decideAfterDebit(round, { result, sentAt: progress.sentAt!, now: new Date() });
  const isSaved = await save({ ...settlement, ...progress }, next);
  recordAttempt(dependencies, settlement, { attempt: result, next, startedAt });
  if (!isSaved || result.outcome !== "REJECTED") return;

  // `sentAt`を戻してから更新の対象にする。更新が終わらなくても、次の段が以前の送信を結果不明と判断しない。
  const winnerIndexes = result.rejectedWinners
    .filter(({ reason }) => reason === "AUTHORIZATION_UNAVAILABLE")
    .map(({ index }) => index);
  if (winnerIndexes.length === 0) return;
  await preparation.debit.rejectTokens({
    winnerIndexes,
    settlementCreatedAt: settlement.createdAt,
  });
}

// --------------------------------------------------

/** 試行時刻の来た精算があれば、その落札者を計算できる状態で返す。期限を過ぎていれば、ここで終える。 */
async function startRound(
  dependencies: AdvanceSettlementDependencies,
  auctionId: string,
): Promise<ActiveRound | null> {
  const auction = await advanceAuction(dependencies, auctionId);
  const now = new Date();
  const settlement = auction.pendingSettlement;
  if (!settlement?.nextAttemptAt || settlement.nextAttemptAt > now) return null;

  const { target, bidderUserIds } = await readTarget(dependencies.rooms, auction, settlement);
  const round: ActiveRound = {
    auction,
    settlement,
    bidderUserIds,
    calculatePlan: (rejectedUsers) => calculateSettlementPlan({ auction, target, rejectedUsers }),
  };
  const expired = expireSettlement(settlement, now);
  if (!expired) return round;

  if (await saveProgress(dependencies, round, { current: settlement, next: expired })) {
    recordExpiration(dependencies, settlement, { status: expired.status, now });
  }
  return null;
}

async function readTarget(
  rooms: AuctionRoomRepository,
  { id, remainingQuantity }: RoomAuction,
  { purchase }: PendingSettlement,
): Promise<{ target: SettlementTarget; bidderUserIds: string[] }> {
  if (purchase) {
    const { buyerUserId, ...order } = purchase;
    return { target: { type: "BUY_NOW", userId: buyerUserId, ...order }, bidderUserIds: [] };
  }
  const bids = await rooms.listBids(id);
  return {
    target: { type: "CLOSING", bids, remainingQuantity },
    bidderUserIds: [...new Set(bids.map(({ userId }) => userId))],
  };
}

/**
 * 精算の結果を、通知と合わせて保存する。
 * 即時購入の結果が確定したら、残数量で販売を再開し、終了の条件を満たしていれば終了する。
 * 読んだときから精算が変わっていれば、何も保存せずに`false`を返す。
 */
async function saveProgress(
  dependencies: AdvanceSettlementDependencies,
  {
    auction,
    settlement: { id: settlementId, purchase },
    calculatePlan,
    bidderUserIds,
  }: ActiveRound,
  { current, next }: { current: PendingSettlement; next: SettlementProgress },
): Promise<boolean> {
  const { rooms, publisher } = dependencies;
  const now = new Date();
  const resumption =
    purchase && next.status !== "DEBITING"
      ? await describeResumption(rooms, auction, { purchase, status: next.status })
      : null;
  const change = resumption?.change ?? { nextVersion: auction.version };
  const isCommitted = await rooms.commit(auction, {
    ...change,
    decidedAt: now,
    settlement: { current, next },
    notifications: [
      ...(change.notifications ?? []),
      ...(next.status === "DEBITING"
        ? []
        : createSettlementNotifications({
            settlementId,
            status: next.status,
            sellerUserId: auction.sellerUserId,
            buyerUserId: purchase && purchase.buyerUserId,
            winnerUserIds: calculatePlan(next.rejectedUsers).map(({ userId }) => userId),
            bidderUserIds,
          })),
    ],
  });
  if (!isCommitted || !resumption) return isCommitted;

  publisher.publish({
    auctionId: auction.id,
    version: change.nextVersion,
    occurredAt: now,
    events: resumption.events,
  });
  await advanceAuction(dependencies, auction.id);
  return true;
}

/**
 * 即時購入の結果で決まった残数量から、自動入札の到達額を計算し、一緒に保存する内容と配信する出来事を求める。
 * 暫定の落札者から外れた人は、数量を確保する前の配分と比べて求める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#即時購入
 */
async function describeResumption(
  rooms: AuctionRoomRepository,
  auction: RoomAuction,
  { purchase, status }: { purchase: Purchase; status: SettlementProgress["status"] },
): Promise<{ change: Omit<AuctionChange, "decidedAt">; events: AuctionEventData[] }> {
  const { bidders, bids, autoBids } = await rooms.getStandings(auction.id);
  const quantityBeforeReservation = auction.remainingQuantity + purchase.quantity;
  const remainingQuantity =
    status === "FAILED_RESTORED" ? quantityBeforeReservation : auction.remainingQuantity;
  // 残数量がなければ誰も落札できないため、自動入札を上げない。
  const newBids =
    remainingQuantity === 0
      ? []
      : calculateAutoBids({ bids, autoBids, remainingQuantity, openingBid: null });
  const { change, events } = describeAllocationChange({
    auction,
    bidders,
    before: { rankedBids: rankBidders(bids), remainingQuantity: quantityBeforeReservation },
    after: { rankedBids: rankBidders([...bids, ...newBids]), remainingQuantity },
    newBids,
    autoBids,
  });
  return {
    change,
    events: [{ eventType: "QUANTITY_CHANGED", remainingQuantity, buyNowPending: false }, ...events],
  };
}

// --------------------------------------------------

type Attempt = Exclude<DebitPreparation, { outcome: "READY" }> | DebitResult;

/** 障害でない試行の結果。ほかの結果は障害とする。 */
const ATTEMPT_OUTCOMES: Partial<Record<Attempt["outcome"], OperationOutcome>> = {
  DEBITED: "SUCCEEDED",
  TOKENS_REMAINING: "SUCCEEDED",
  UNAUTHORIZED: "REJECTED",
  REJECTED: "REJECTED",
  CRITERION_UNAVAILABLE: "REJECTED",
};

/** 1段の結果を、金額と拒否された人を除いて記録する。 */
function recordAttempt(
  { logger, metrics }: AdvanceSettlementDependencies,
  { id, createdAt }: PendingSettlement,
  {
    attempt,
    next: { status },
    startedAt,
  }: { attempt: Attempt; next: SettlementProgress; startedAt: number },
) {
  const now = Date.now();
  const durationMs = now - startedAt;
  const outcome = ATTEMPT_OUTCOMES[attempt.outcome] ?? "FAILED";
  logger.log({
    level: outcome === "FAILED" ? "warn" : "info",
    event: "SETTLEMENT",
    correlationId: id,
    outcome,
    code: attempt.outcome,
    durationMs,
    ...("cause" in attempt && { error: attempt.cause }),
  });
  metrics.record({
    event: "SETTLEMENT",
    outcome: attempt.outcome,
    resourceStatus: status,
    durationMs,
  });
  const elapsedMs = now - createdAt.getTime();
  if (status === "DEBITING" && elapsedMs >= STALLED_AFTER_MS) {
    metrics.record({
      event: "SETTLEMENT_STALLED",
      outcome: attempt.outcome,
      resourceStatus: status,
      delaySeconds: elapsedMs / 1000,
    });
  }
}

function recordExpiration(
  { logger, metrics }: AdvanceSettlementDependencies,
  { id, createdAt }: PendingSettlement,
  { status, now }: { status: SettlementProgress["status"]; now: Date },
) {
  logger.log({
    level: "error",
    event: "SETTLEMENT",
    correlationId: id,
    outcome: "FAILED",
    code: "EXPIRED",
  });
  metrics.record({
    event: "SETTLEMENT_EXPIRED",
    resourceStatus: status,
    delaySeconds: (now.getTime() - createdAt.getTime()) / 1000,
  });
}
