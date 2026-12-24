import { compareBids } from "../domain/bid-standings.ts";
import { calculateRemainingQuantity } from "../domain/buy-now.ts";
import { calculatePackageTick } from "../domain/point-package-components.ts";
import { findFixedConnectionId } from "./fixed-points-connection.ts";
import type { AuctionViewRepository } from "./ports/auction-view-repository.ts";
import type { PointsProvider } from "./ports/points-provider.ts";
import { UseCaseError } from "./use-case-error.ts";

/**
 * オークションの詳細に、保存した条件から求める値と、本人だけに見せる値を加えて返す。
 * 設定から消えた接続先は、表示名の代わりに`providerId`を返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#一覧と詳細のapi
 */
export async function getAuction(
  {
    auctionViews,
    pointsProviders,
  }: { auctionViews: AuctionViewRepository; pointsProviders: readonly PointsProvider[] },
  { auctionId, viewerUserId }: { auctionId: string; viewerUserId: string | null },
) {
  const record = await auctionViews.find(auctionId, viewerUserId);
  if (!record) throw new UseCaseError("RESOURCE_NOT_FOUND");
  const {
    bidders,
    buyNowSettlements,
    buyNowPriceTickCount,
    viewerAutoBidMaxTickCount,
    isWatchedByViewer,
    ...auction
  } = record;
  const packageTick = calculatePackageTick(auction.components);
  return {
    ...auction,
    providerDisplayName:
      pointsProviders.find(({ providerId }) => providerId === auction.providerId)?.displayName ??
      auction.providerId,
    packageTick,
    buyNowPrice: buyNowPriceTickCount && buyNowPriceTickCount.times(packageTick),
    remainingQuantity: calculateRemainingQuantity(auction.quantity, buyNowSettlements),
    buyNowPending: buyNowSettlements.some(({ status }) => status === "DEBITING"),
    bidders: bidders.toSorted(compareBids).map(({ userId, name, priceTickCount, quantity }) => ({
      userId,
      name,
      priceTickCount,
      quantity,
    })),
    viewer:
      viewerUserId === null
        ? null
        : {
            autoBidMaxTickCount: viewerAutoBidMaxTickCount,
            pointsConnectionId: findFixedConnectionId(record, viewerUserId),
            isWatched: isWatchedByViewer,
          },
  };
}
