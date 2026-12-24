import { nanoid } from "nanoid";

import { rankBidders } from "../../domain/bid-standings.ts";
import { findBuyNowRejection } from "../../domain/buy-now.ts";
import type { BuyNowRequest } from "../ports/auction-rooms.ts";
import { UseCaseError } from "../use-case-error.ts";
import { type OrderDependencies, executeOrder } from "./execute-order.ts";
import { describeAllocationChange } from "./new-bids.ts";

/**
 * 即時購入の全数量を確保し、購入者への精算を作る。
 * 引き落としはアラームで進め、自動入札は結果が確定してから計算する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#即時購入api
 * @see ./advance-settlement.ts
 */
export function buyAuction(
  dependencies: OrderDependencies,
  request: BuyNowRequest,
): Promise<{ settlementId: string }> {
  const { quantity } = request;
  return executeOrder(
    dependencies,
    "BUY_NOW",
    request,
    ({ auction, standings: { bidders, bids, autoBids }, payer, now }) => {
      const rejection = findBuyNowRejection(auction, quantity);
      if (rejection) throw new UseCaseError(rejection);

      const settlementId = nanoid();
      const remainingQuantity = auction.remainingQuantity - quantity;
      // 暫定の落札者から外れたかは、結果が確定してから確保の前の配分と比べて知らせる。
      const reserved = { rankedBids: rankBidders(bids), remainingQuantity };
      const { change } = describeAllocationChange({
        auction,
        bidders,
        before: reserved,
        after: reserved,
        newBids: [],
        autoBids,
      });
      return {
        responseStatus: 202,
        data: { settlementId },
        change: {
          ...change,
          newSettlement: {
            id: settlementId,
            purchase: {
              buyerUserId: payer.userId,
              pointsConnectionId: payer.pointsConnectionId,
              quantity,
            },
            idempotencyKey: nanoid(),
            status: "DEBITING",
            nextAttemptAt: now,
          },
        },
        events: [{ eventType: "QUANTITY_CHANGED", remainingQuantity, buyNowPending: true }],
      };
    },
  );
}
