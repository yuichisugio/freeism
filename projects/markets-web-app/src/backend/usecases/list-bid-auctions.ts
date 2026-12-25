import { calculatePackageTick } from "../domain/point-package-components.ts";
import type { AuctionViewRepository } from "./ports/auction-view-repository.ts";

/**
 * 本人が入札したオークションに、本人の現在の入札の額を加えて、最新の入札日時の新しい順に返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#履歴
 */
export async function listBidAuctions(
  { auctionViews }: { auctionViews: AuctionViewRepository },
  { viewerUserId, page }: { viewerUserId: string; page: number },
) {
  const { items, ...pageInfo } = await auctionViews.listBidBy(viewerUserId, page);
  return {
    ...pageInfo,
    items: items.map(({ components, myBid, ...auction }) => ({
      ...auction,
      components: components.map(({ evaluationCriterionId, name, weight }) => ({
        evaluationCriterionId,
        name,
        weight,
      })),
      myBid: {
        price: myBid.priceTickCount.times(calculatePackageTick(components)),
        quantity: myBid.quantity,
      },
    })),
  };
}
