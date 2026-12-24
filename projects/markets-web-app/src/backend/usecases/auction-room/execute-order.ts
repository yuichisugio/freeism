import { findBiddingRejection } from "../../domain/auction-status.ts";
import { findFixedConnectionId } from "../fixed-points-connection.ts";
import { executeIdempotently } from "../idempotency.ts";
import type { AuctionEventData } from "../ports/auction-event-publisher.ts";
import type {
  AuctionChange,
  AuctionRoomRepository,
  BidStandings,
  Payer,
  RoomAuction,
} from "../ports/auction-room-repository.ts";
import type {
  IdempotencyRecord,
  IdempotencyResultRepository,
  IdempotencyScope,
  IdempotentOutcome,
} from "../ports/idempotency-result-repository.ts";
import { UseCaseError } from "../use-case-error.ts";
import { type AdvanceAuctionDependencies, advanceAuction } from "./advance-auction.ts";

export type OrderDependencies = AdvanceAuctionDependencies & {
  idempotencyResults: IdempotencyResultRepository;
};

/** 入札と即時購入に共通する要求の項目。 */
interface OrderRequest {
  auctionId: string;
  userId: string;
  idempotencyKey: string;
  /**
   * 支払いに使うPoints連携。
   * 支払名義を固定した後は省ける。
   */
  pointsConnectionId?: string;
}

/** 注文を受理できるかの判定に使う、現在の状態。 */
interface OrderContext {
  auction: RoomAuction;
  standings: BidStandings;
  payer: Payer;
  /** 本人の表示名。 */
  name: string;
  now: Date;
}

/** 受理した注文の応答と、保存・配信する内容。 */
interface AcceptedOrder<Data> extends IdempotentOutcome<Data> {
  change: Omit<AuctionChange, "decidedAt" | "payer" | "idempotencyRecord">;
  events: readonly AuctionEventData[];
}

/** 計算してから確定するまでに、計算に使った状態が変わったことを表す。 */
class StaleStateError extends Error {}

/**
 * 入札か即時購入を、本人・オークションの状態・支払名義を確かめてから受理し、1回だけ確定して配信する。
 * 冪等性の照合から確定までを、AuctionRoomの待ち行列の中で行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#入札api
 */
export async function executeOrder<Data>(
  dependencies: OrderDependencies,
  operation: IdempotencyScope["operation"],
  request: OrderRequest,
  /** 注文ごとの条件を確かめ、受理する内容を求める。 */
  decide: (context: OrderContext) => AcceptedOrder<Data>,
): Promise<Data> {
  const { userId, idempotencyKey, ...payload } = request;
  try {
    const { data } = await executeIdempotently(
      dependencies,
      { actorUserId: userId, operation, idempotencyKey, payload },
      () => prepareOrder(dependencies, request, decide),
    );
    return data;
  } catch (error) {
    // 連携の解除が先に確定していれば、現在の状態から判定し直す。
    if (error instanceof StaleStateError) {
      return executeOrder(dependencies, operation, request, decide);
    }
    throw error;
  }
}

// --------------------------------------------------

async function prepareOrder<Data>(
  dependencies: OrderDependencies,
  request: OrderRequest,
  decide: (context: OrderContext) => AcceptedOrder<Data>,
) {
  const { rooms, publisher } = dependencies;
  const { auctionId, userId } = request;
  const auction = await advanceAuction(dependencies, auctionId);
  const now = new Date();
  if (auction.sellerUserId === userId) throw new UseCaseError("SELLER_CANNOT_BID");
  const rejection = findBiddingRejection(auction, now);
  if (rejection) throw new UseCaseError(rejection);

  const standings = await rooms.getStandings(auctionId);
  const { payer, name } = await resolvePayer(rooms, { auction, standings, request });
  const { change, events, ...outcome } = decide({ auction, standings, payer, name, now });
  return {
    ...outcome,
    commit: async (idempotencyRecord: IdempotencyRecord) => {
      const isCommitted = await rooms.commit(auction, {
        ...change,
        decidedAt: now,
        payer,
        idempotencyRecord,
      });
      if (!isCommitted) throw new StaleStateError();
      if (events.length === 0) return;
      publisher.publish({ auctionId, version: change.nextVersion, occurredAt: now, events });
    },
  };
}

/**
 * 支払いに使う連携を決め、有効なことを確かめる。
 * 入札か即時購入で固定した支払名義があれば、その連携だけを使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#bid
 */
async function resolvePayer(
  rooms: AuctionRoomRepository,
  {
    auction: { providerId, buyNowSettlements },
    standings: { bidders },
    request: { userId, pointsConnectionId: requestedConnectionId },
  }: { auction: RoomAuction; standings: BidStandings; request: OrderRequest },
): Promise<{ payer: Payer; name: string }> {
  const fixedConnectionId = findFixedConnectionId({ bidders, buyNowSettlements }, userId);
  const pointsConnectionId = requestedConnectionId ?? fixedConnectionId;
  if (!pointsConnectionId) {
    throw new UseCaseError("VALIDATION_FAILED", {
      errors: [{ field: "pointsConnectionId", code: "REQUIRED" }],
    });
  }
  const payer = { userId, pointsConnectionId, providerId };
  const name =
    fixedConnectionId && pointsConnectionId !== fixedConnectionId
      ? undefined
      : await rooms.findPayerName(payer);
  if (name === undefined) throw new UseCaseError("POINTS_LINK_REQUIRED");
  return { payer, name };
}
