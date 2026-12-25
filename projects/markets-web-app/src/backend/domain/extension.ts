import {
  type CurrentBid,
  allocateQuantities,
  calculateCurrentPriceTickCount,
} from "../../shared/utils/bid-ranking.ts";

/** 出品者が開始前に固定する終了延長ルール。 */
export interface ExtensionRule {
  extensionThresholdSeconds: number;
  extensionDurationSeconds: number;
  maxExtensions: number;
}

/**
 * 延長のきっかけになる入札を受理した時点から、延長後の終了時刻と延長した回数を求める。
 * 延長しない場合は`null`を返す。
 */
export function calculateExtension(
  {
    endsAt,
    extensionCount,
    extensionRule,
  }: { endsAt: Date; extensionCount: number; extensionRule: ExtensionRule | null },
  acceptedAt: Date,
): { endsAt: Date; extensionCount: number } | null {
  if (!extensionRule || extensionCount >= extensionRule.maxExtensions) return null;

  const remainingMs = endsAt.getTime() - acceptedAt.getTime();
  if (remainingMs > extensionRule.extensionThresholdSeconds * 1_000) return null;
  return {
    endsAt: new Date(endsAt.getTime() + extensionRule.extensionDurationSeconds * 1_000),
    extensionCount: extensionCount + 1,
  };
}

/** 自動入札の計算後に、現在価格・暫定の落札者・割当数量のどれかが変わったかを判定する。 */
export function isExtensionTrigger({
  rankedBidsBefore,
  rankedBidsAfter,
  remainingQuantity,
}: {
  /** 入札の前の、順位の順に並べた入札者ごとの現在の入札。 */
  rankedBidsBefore: readonly CurrentBid[];
  /** 自動入札の計算後の、順位の順に並べた入札者ごとの現在の入札。 */
  rankedBidsAfter: readonly CurrentBid[];
  /** 即時購入の分を除いた販売数量。入札を受理した時点なので、1以上になる。 */
  remainingQuantity: number;
}): boolean {
  const before = calculateProvisionalResult(rankedBidsBefore, remainingQuantity);
  const after = calculateProvisionalResult(rankedBidsAfter, remainingQuantity);
  return (
    !before.currentPrice.eq(after.currentPrice) ||
    before.allocatedQuantities.size !== after.allocatedQuantities.size ||
    [...after.allocatedQuantities].some(
      ([userId, quantity]) => before.allocatedQuantities.get(userId) !== quantity,
    )
  );
}

/** 現在価格と、暫定の落札者ごとの割当数量を求める。 */
function calculateProvisionalResult(rankedBids: readonly CurrentBid[], remainingQuantity: number) {
  return {
    currentPrice: calculateCurrentPriceTickCount({
      rankedBids,
      remainingQuantity,
      buyNowPriceTickCount: null,
    }),
    allocatedQuantities: new Map(
      allocateQuantities(rankedBids, remainingQuantity)
        .filter(({ allocatedQuantity }) => allocatedQuantity > 0)
        .map(({ bid, allocatedQuantity }) => [bid.userId, allocatedQuantity]),
    ),
  };
}
