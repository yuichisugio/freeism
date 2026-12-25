import BigNumber from "bignumber.js";

import type { AutoBid } from "../../domain/auto-bid.ts";
import { rankBidders } from "../../domain/bid-standings.ts";
import { findBidRejection, placeBid as calculateNewBids } from "../../domain/bid.ts";
import {
  type ExtensionRule,
  calculateExtension,
  isExtensionTrigger,
} from "../../domain/extension.ts";
import { calculatePackageTick } from "../../domain/point-package-components.ts";
import type { RoomAuction } from "../ports/auction-room-repository.ts";
import type { AcceptedBid, BidRequest } from "../ports/auction-rooms.ts";
import { UseCaseError } from "../use-case-error.ts";
import { type OrderDependencies, executeOrder } from "./execute-order.ts";
import { describeNewBids } from "./new-bids.ts";

/**
 * 入札か自動入札の上限の設定を受理し、自動入札の増額・終了延長・通知と合わせて確定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#入札api
 */
export function placeBid(
  dependencies: OrderDependencies,
  request: BidRequest,
): Promise<AcceptedBid> {
  const { userId, quantity } = request;
  return executeOrder(
    dependencies,
    "BID_PLACE",
    request,
    ({ auction, standings, payer, name, now }) => {
      const { bids, autoBids: currentAutoBids } = standings;
      const order = {
        userId,
        quantity,
        priceTickCount: toTickCount(request.priceTickCount),
        autoBidMaxTickCount: toTickCount(request.autoBidMaxTickCount),
      };
      const currentAutoBidMaxTickCount =
        currentAutoBids.find((autoBid) => autoBid.userId === userId)?.autoBidMaxTickCount ?? null;
      const rejection = findBidRejection({
        auction: { ...auction, packageTick: calculatePackageTick(auction.pointPackageComponents) },
        bids,
        currentAutoBidMaxTickCount,
        order,
      });
      if (rejection) throw new UseCaseError(rejection);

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
      return {
        responseStatus: 200,
        data: {
          version: change.nextVersion,
          acceptedPriceTickCount: acceptedPriceTickCount.toFixed(),
          quantity,
        },
        change: { ...change, ...(extension && { extension }), autoBid: newAutoBid },
        events: [
          ...events,
          ...(extension ? [{ eventType: "EXTENDED" as const, ...extension }] : []),
        ],
      };
    },
  );
}

// --------------------------------------------------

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
