import { useQuery } from "@tanstack/react-query";

import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { auctionDetailMessages } from "../../i18n/messages/auction-detail-messages.ts";
import { bidsQuery } from "../../query/auction.ts";
import { Amount } from "../amount.tsx";
import { DataTable } from "../data-table.tsx";
import { DateTime } from "../date-time.tsx";
import { PagedResult } from "../paged-result.tsx";
import { UserLink } from "../user-name.tsx";
import { toUnitPrice } from "./ranking.tsx";

/** 入札履歴。新しい順に、ページに分けて表示する。 */
export function BidHistory({
  auction: { auctionId, packageTick },
  page,
  onPageChange,
}: {
  auction: AuctionDetail;
  page: number | undefined;
  onPageChange: (page: number | undefined) => void;
}) {
  const { history } = useMessages(auctionDetailMessages);
  const bids = useQuery(bidsQuery(auctionId, page));
  return (
    <PagedResult emptyMessage={history.empty} onPageChange={onPageChange} query={bids}>
      {(items) => (
        <DataTable
          columns={[
            { label: history.bidAt },
            { label: history.bidder },
            { label: history.price, isNumber: true },
            { label: history.quantity, isNumber: true },
            { label: history.method },
          ]}
          label={history.title}
          rows={items.map((bid) => ({
            key: String(bid.reachedSequence),
            cells: [
              <DateTime key="bidAt" value={bid.bidAt} />,
              <div className="min-w-29" key="bidder">
                <UserLink name={bid.name} userId={bid.userId} />
              </div>,
              <Amount key="price" value={toUnitPrice(bid.priceTickCount, packageTick)} />,
              formatNumber(bid.quantity),
              <span className="whitespace-nowrap" key="method">
                {history.methods[bid.bidType]}
              </span>,
            ],
          }))}
        />
      )}
    </PagedResult>
  );
}
