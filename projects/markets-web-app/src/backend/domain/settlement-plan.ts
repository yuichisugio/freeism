import type BigNumber from "bignumber.js";

import {
  type RequiredAmount,
  calculateRequiredAmounts,
  calculateTotalPrice,
} from "../../shared/utils/price.ts";
import type { Bid } from "./bid-standings.ts";
import { type PointPackageComponent, calculatePackageTick } from "./point-package-components.ts";
import { type Winner, calculateWinners } from "./winners.ts";

/** 精算の状態。`FAILED_RESTORED`は即時購入だけで使う。 */
export type SettlementStatus = "DEBITING" | "SETTLED" | "SETTLEMENT_FAILED" | "FAILED_RESTORED";

/** 落札者・購入者から除外した人と、その理由。 */
export interface RejectedUser {
  userId: string;
  reason: "INSUFFICIENT_BALANCE" | "AUTHORIZATION_UNAVAILABLE";
}

/** 終了時の精算の対象。 */
interface ClosingTarget {
  type: "CLOSING";
  /**
   * オークションの入札の全件。
   * `reachedSequence`の昇順に並べて渡す。
   * 途中の額へ到達した順でも価格が変わるため、現在の入札だけに絞らない。
   */
  bids: readonly (Bid & { pointsConnectionId: string })[];
  /** 即時購入の分を除いた販売数量。 */
  remainingQuantity: number;
}

/** 即時購入の精算の対象。 */
interface BuyNowTarget {
  type: "BUY_NOW";
  /** 購入者。 */
  userId: string;
  pointsConnectionId: string;
  /** 確保した数量。 */
  quantity: number;
}

export type SettlementTarget = ClosingTarget | BuyNowTarget;

/** ポイントを支払う落札者・購入者。 */
export interface PayingWinner extends Winner {
  /** 固定した支払名義。 */
  pointsConnectionId: string;
  /** 1個当たりの価格。ポイント額とする。 */
  unitPrice: BigNumber;
  /** 評価軸ごとの必要額。オークションに保存した評価軸の順に並べる。 */
  components: RequiredAmount[];
}

/**
 * 保存済みの行だけから、精算の落札者・数量・価格・必要額を求める。
 * 同じ行からは、常に同じ内容を同じ並び順で返す。
 * 除外で支払う人がいなくなれば、空の配列を返す。
 *
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#settlement
 */
export function calculateSettlementPlan({
  auction: { buyNowPriceTickCount, pointPackageComponents },
  target,
  rejectedUsers,
}: {
  auction: {
    buyNowPriceTickCount: BigNumber | null;
    pointPackageComponents: readonly Pick<
      PointPackageComponent,
      "evaluationCriterionId" | "weight" | "minimumUnit"
    >[];
  };
  target: SettlementTarget;
  rejectedUsers: readonly RejectedUser[];
}): PayingWinner[] {
  const excludedUserIds = rejectedUsers.map(({ userId }) => userId);
  const packageTick = calculatePackageTick(pointPackageComponents);
  const toPayingWinner = (winner: Winner & { pointsConnectionId: string }): PayingWinner => ({
    ...winner,
    unitPrice: calculateTotalPrice({ ...winner, packageTick, quantity: 1 }),
    components: calculateRequiredAmounts({
      ...winner,
      packageTick,
      components: pointPackageComponents,
    }),
  });

  if (target.type === "BUY_NOW") {
    const { userId, pointsConnectionId, quantity } = target;
    return excludedUserIds.includes(userId)
      ? []
      : [
          toPayingWinner({
            userId,
            pointsConnectionId,
            quantity,
            priceTickCount: buyNowPriceTickCount!,
          }),
        ];
  }
  const { bids, remainingQuantity } = target;
  const connectionIdByUserId = new Map(
    bids.map(({ userId, pointsConnectionId }) => [userId, pointsConnectionId]),
  );
  return calculateWinners({ bids, remainingQuantity, excludedUserIds }).map((winner) =>
    toPayingWinner({ ...winner, pointsConnectionId: connectionIdByUserId.get(winner.userId)! }),
  );
}
