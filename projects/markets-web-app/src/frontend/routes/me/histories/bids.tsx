import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import * as v from "valibot";

import type { BidAuction } from "../../../../shared/contracts/auctions.ts";
import { AuctionCard, AuctionCardList } from "../../../components/auction-card.tsx";
import { HistoryHeading } from "../../../components/histories/history-heading.tsx";
import { PagedResult } from "../../../components/paged-result.tsx";
import { PriceByQuantity } from "../../../components/settlements/price-by-quantity.tsx";
import { WatchButton } from "../../../components/watch-button.tsx";
import { useMessages } from "../../../i18n/language.ts";
import { historyMessages } from "../../../i18n/messages/history-messages.ts";
import { layoutMessages } from "../../../i18n/messages/layout-messages.ts";
import { pageQuery } from "../../../query/api-query.ts";
import { searchPage } from "../../../search-params.ts";

export const Route = createFileRoute("/me/histories/bids")({
  staticData: { access: "user" },
  validateSearch: v.object({ page: searchPage }),
  component: BidHistoryScreen,
});

/**
 * 入札履歴。オークションごとに、自分の現在の入札を添える。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#履歴
 */
function BidHistoryScreen() {
  const messages = useMessages(historyMessages);
  const { bidHistory } = useMessages(layoutMessages);
  const navigate = Route.useNavigate();
  const { page } = Route.useSearch();
  const auctions = useQuery(pageQuery<BidAuction>("session", "/me/bid-auctions", { page }));

  return (
    <>
      <HistoryHeading title={bidHistory} />
      <PagedResult
        emptyMessage={messages.noBidAuctions}
        onPageChange={(nextPage) =>
          void navigate({ search: { page: nextPage }, resetScroll: false })
        }
        query={auctions}
      >
        {(items) => (
          <AuctionCardList>
            {items.map((auction) => (
              <AuctionCard
                action={<WatchButton {...auction} />}
                auction={auction}
                key={auction.auctionId}
              >
                <p>
                  {messages.myBid} <PriceByQuantity {...auction.myBid} />
                </p>
              </AuctionCard>
            ))}
          </AuctionCardList>
        )}
      </PagedResult>
    </>
  );
}
