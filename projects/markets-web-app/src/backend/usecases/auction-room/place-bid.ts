import BigNumber from "bignumber.js";

import { findBiddingRejection } from "../../domain/auction-status.ts";
import type { AutoBid } from "../../domain/auto-bid.ts";
import { rankBidders } from "../../domain/bid-standings.ts";
import { findBidRejection, placeBid as calculateNewBids } from "../../domain/bid.ts";
import {
  type ExtensionRule,
  calculateExtension,
  isExtensionTrigger,
} from "../../domain/extension.ts";
import { calculatePackageTick } from "../../domain/point-package-components.ts";
import { findFixedConnectionId } from "../fixed-points-connection.ts";
import { executeIdempotently } from "../idempotency.ts";
import type {
  AuctionRoomRepository,
  BidStandings,
  Payer,
  RoomAuction,
} from "../ports/auction-room-repository.ts";
import type { AcceptedBid, BidRequest } from "../ports/auction-rooms.ts";
import type {
  IdempotencyRecord,
  IdempotencyResultRepository,
} from "../ports/idempotency-result-repository.ts";
import { UseCaseError } from "../use-case-error.ts";
import { type AdvanceAuctionDependencies, advanceAuction } from "./advance-auction.ts";
import { describeNewBids } from "./new-bids.ts";

type PlaceBidDependencies = AdvanceAuctionDependencies & {
  idempotencyResults: IdempotencyResultRepository;
};

/** 計算してから確定するまでに、計算に使った状態が変わったことを表す。 */
class StaleStateError extends Error {}

/**
 * 入札か自動入札の上限の設定を受理し、自動入札の増額・終了延長・通知と合わせて確定する。
 * 冪等性の照合から確定までを、AuctionRoomの待ち行列の中で行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#入札api
 */
export async function placeBid(
  dependencies: PlaceBidDependencies,
  request: BidRequest,
): Promise<AcceptedBid> {
  const { userId, idempotencyKey, ...payload } = request;
  try {
    const { data } = await executeIdempotently(
      dependencies,
      { actorUserId: userId, operation: "BID_PLACE", idempotencyKey, payload },
      () => prepareBid(dependencies, request),
    );
    return data;
  } catch (error) {
    // 連携の解除が先に確定していれば、現在の状態から判定し直す。
    if (error instanceof StaleStateError) return placeBid(dependencies, request);
    throw error;
  }
}

// --------------------------------------------------

/** 現在の状態で受理できるかを確かめ、保存する内容を求める。 */
async function prepareBid(dependencies: PlaceBidDependencies, request: BidRequest) {
  const { rooms, publisher } = dependencies;
  const { auctionId, userId, quantity } = request;
  const auction = await advanceAuction(dependencies, auctionId);
  const now = new Date();
  if (auction.sellerUserId === userId) throw new UseCaseError("SELLER_CANNOT_BID");
  const biddingRejection = findBiddingRejection(auction, now);
  if (biddingRejection) throw new UseCaseError(biddingRejection);

  const standings = await rooms.getStandings(auctionId);
  const { payer, name } = await resolvePayer(rooms, { auction, standings, request });

  const { bids, autoBids: currentAutoBids } = standings;
  const order = {
    userId,
    quantity,
    priceTickCount: toTickCount(request.priceTickCount),
    autoBidMaxTickCount: toTickCount(request.autoBidMaxTickCount),
  };
  const currentAutoBidMaxTickCount =
    currentAutoBids.find((autoBid) => autoBid.userId === userId)?.autoBidMaxTickCount ?? null;
  const bidRejection = findBidRejection({
    auction: { ...auction, packageTick: calculatePackageTick(auction.pointPackageComponents) },
    bids,
    currentAutoBidMaxTickCount,
    order,
  });
  if (bidRejection) throw new UseCaseError(bidRejection);

  // 上限を先に設定した人を決める日時を保つため、同じ上限なら設定し直さない。
  const newAutoBid =
    order.autoBidMaxTickCount && !currentAutoBidMaxTickCount?.eq(order.autoBidMaxTickCount)
      ? { userId, autoBidMaxTickCount: order.autoBidMaxTickCount }
      : undefined;
  const autoBids: AutoBid[] = newAutoBid
    ? [
        ...currentAutoBids.filter((autoBid) => autoBid.userId !== userId),
        { ...newAutoBid, updatedAt: now },
      ]
    : currentAutoBids;
  const { newBids, acceptedPriceTickCount } = calculateNewBids({
    bids,
    autoBids,
    remainingQuantity: auction.remainingQuantity,
    order,
  });

  const rankedBidsBefore = rankBidders(bids);
  const rankedBidsAfter = rankBidders([...bids, ...newBids]);
  const { change, events } = describeNewBids({
    auction,
    bidders: [...standings.bidders, { ...payer, name }],
    rankedBidsBefore,
    rankedBidsAfter,
    newBids,
    autoBids,
  });
  const extension = isExtensionTrigger({
    rankedBidsBefore,
    rankedBidsAfter,
    remainingQuantity: auction.remainingQuantity,
  })
    ? calculateExtension({ ...auction, extensionRule: toExtensionRule(auction) }, now)
    : null;

  const data: AcceptedBid = {
    version: change.nextVersion,
    acceptedPriceTickCount: acceptedPriceTickCount.toFixed(),
    quantity,
  };
  return {
    responseStatus: 200 as const,
    data,
    commit: async (idempotencyRecord: IdempotencyRecord) => {
      const isCommitted = await rooms.commit(auction, {
        ...change,
        decidedAt: now,
        ...(extension && { extension }),
        autoBid: newAutoBid,
        payer,
        idempotencyRecord,
      });
      if (!isCommitted) throw new StaleStateError();
      if (events.length === 0) return;
      publisher.publish({
        auctionId,
        version: change.nextVersion,
        occurredAt: now,
        events: [
          ...events,
          ...(extension ? [{ eventType: "EXTENDED" as const, ...extension }] : []),
        ],
      });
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
  }: { auction: RoomAuction; standings: BidStandings; request: BidRequest },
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

function toTickCount(value: string | undefined): BigNumber | null {
  return value === undefined ? null : new BigNumber(value);
}

/** 終了延長の3つの列は、すべて値を持つか、すべて`null`のどちらかになる。 */
function toExtensionRule({
  extensionThresholdSeconds,
  extensionDurationSeconds,
  maxExtensions,
}: RoomAuction): ExtensionRule | null {
  return maxExtensions === null
    ? null
    : {
        extensionThresholdSeconds: extensionThresholdSeconds!,
        extensionDurationSeconds: extensionDurationSeconds!,
        maxExtensions,
      };
}
