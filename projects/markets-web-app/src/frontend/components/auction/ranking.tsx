import { Chip } from "@heroui/react";

import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import { normalizeAmount } from "../../../shared/utils/amount.ts";
import { allocateQuantities } from "../../../shared/utils/bid-ranking.ts";
import { calculateTotalPrice } from "../../../shared/utils/price.ts";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { auctionDetailMessages } from "../../i18n/messages/auction-detail-messages.ts";
import { Amount } from "../amount.tsx";
import { DataTable } from "../data-table.tsx";
import { EmptyMessage } from "../query-result.tsx";
import { useDisplayName, UserLink } from "../user-name.tsx";

/** 価格の刻みの個数を、1個当たりの額にする。 */
export function toUnitPrice(priceTickCount: string, packageTick: string): string {
  return normalizeAmount(calculateTotalPrice({ priceTickCount, packageTick, quantity: 1 }));
}

/**
 * 暫定の順位と、割り当てられる数量。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#入札
 */
export function Ranking({
  auction: { bidders, remainingQuantity, packageTick, status },
  viewerId,
}: {
  auction: AuctionDetail;
  viewerId: string | null;
}) {
  const { ranking, history } = useMessages(auctionDetailMessages);
  const displayName = useDisplayName();
  if (bidders.length === 0) return <EmptyMessage>{history.empty}</EmptyMessage>;

  const allocations = allocateQuantities(bidders, remainingQuantity);
  const allocatedTotal = allocations.reduce((total, row) => total + row.allocatedQuantity, 0);
  const lastWinner = allocations.findLast(({ allocatedQuantity }) => allocatedQuantity > 0)?.bid;
  const isFilled = allocatedTotal === remainingQuantity;

  return (
    <>
      <DataTable
        columns={[
          { label: ranking.rank },
          { label: ranking.bidder },
          { label: ranking.price, isNumber: true },
          { label: ranking.requested, isNumber: true },
          { label: ranking.allocated, isNumber: true },
        ]}
        label={ranking.title}
        rows={allocations.map(({ bid, allocatedQuantity }, index) => ({
          key: bid.userId,
          isMuted: allocatedQuantity === 0,
          cells: [
            formatNumber(index + 1),
            <div className="flex min-w-29 flex-wrap items-center gap-2" key="bidder">
              <UserLink name={bid.name} userId={bid.userId} />
              {bid.userId === viewerId && <Chip>{ranking.you}</Chip>}
            </div>,
            <Amount key="price" value={toUnitPrice(bid.priceTickCount, packageTick)} />,
            formatNumber(bid.quantity),
            formatNumber(allocatedQuantity),
          ],
        }))}
      />
      {status === "OPEN" && isFilled && lastWinner && (
        <p className="text-muted mt-2 text-[13px]">
          {ranking.lastWinner[0]}
          <bdi>{displayName(lastWinner.name)}</bdi>
          {ranking.lastWinner[1]}
        </p>
      )}
    </>
  );
}
