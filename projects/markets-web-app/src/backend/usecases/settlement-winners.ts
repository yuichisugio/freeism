import { calculateRemainingQuantity } from "../domain/buy-now.ts";
import {
  calculateSettlementPlan,
  type PayingWinner,
  type RejectedUser,
  type SettlementTarget,
} from "../domain/settlement-plan.ts";
import type {
  SettlementRecord,
  SettlementUser,
  SettlementViewRepository,
} from "./ports/settlement-view-repository.ts";

/** 表示名を加えた、精算の落札者・購入者。 */
export type SettlementWinner = SettlementUser &
  Pick<PayingWinner, "quantity" | "unitPrice" | "components">;

/**
 * 精算の落札者・購入者を、引き落としと同じ計算で順位の順に求める。
 * `SETTLED`では確定した内容、`SETTLEMENT_FAILED`では最後に計算した内容を返す。
 * 結果が確定していない精算と、不成立になった即時購入では、空の配列を返す。
 *
 * 全員分を返すため、応答へ入れる前に`decideSettlementAccess()`で閲覧者に見せてよい分へ絞る。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#落札証明
 */
export async function listSettlementWinners(
  { settlementViews }: { settlementViews: SettlementViewRepository },
  settlement: SettlementRecord,
): Promise<SettlementWinner[]> {
  const { status, purchase, auctionId, auctionQuantity } = settlement;
  if (status !== "SETTLED" && status !== "SETTLEMENT_FAILED") return [];

  if (purchase) {
    const { buyer, ...order } = purchase;
    return calculateWinners(settlement, [buyer], {
      type: "BUY_NOW",
      userId: buyer.userId,
      ...order,
    });
  }
  const { bids, bidders, buyNowSettlements } = await settlementViews.getClosing(auctionId);
  return calculateWinners(settlement, bidders, {
    type: "CLOSING",
    bids,
    remainingQuantity: calculateRemainingQuantity(auctionQuantity, buyNowSettlements),
  });
}

/** 精算の計画を求め、支払名義を除いて表示名を加える。 */
function calculateWinners(
  auction: Pick<SettlementRecord, "buyNowPriceTickCount" | "pointPackageComponents"> & {
    rejectedUsers: RejectedUser[];
  },
  users: readonly SettlementUser[],
  target: SettlementTarget,
): SettlementWinner[] {
  const names = new Map(users.map(({ userId, name }) => [userId, name]));
  return calculateSettlementPlan({ auction, target, rejectedUsers: auction.rejectedUsers }).map(
    ({ userId, quantity, unitPrice, components }) => ({
      userId,
      name: names.get(userId)!,
      quantity,
      unitPrice,
      components,
    }),
  );
}
