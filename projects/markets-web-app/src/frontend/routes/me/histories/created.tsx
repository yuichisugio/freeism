import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import * as v from "valibot";

import type { AuctionSummary } from "../../../../shared/contracts/auctions.ts";
import { ButtonLink } from "../../../components/app-link.tsx";
import { AuctionCard, AuctionCardList } from "../../../components/auction-card.tsx";
import { HistoryHeading } from "../../../components/histories/history-heading.tsx";
import { Notice } from "../../../components/notice.tsx";
import { PagedResult } from "../../../components/paged-result.tsx";
import { WatchButton } from "../../../components/watch-button.tsx";
import { formatNumber } from "../../../i18n/format.ts";
import { useMessages } from "../../../i18n/language.ts";
import { historyMessages } from "../../../i18n/messages/history-messages.ts";
import { layoutMessages } from "../../../i18n/messages/layout-messages.ts";
import { pageQuery } from "../../../query/api-query.ts";
import { searchPage } from "../../../search-params.ts";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** 出品した直後に、出品履歴で案内する件数。 */
    createdAuctionCount?: number;
  }
}

export const Route = createFileRoute("/me/histories/created")({
  staticData: { access: "user" },
  validateSearch: v.object({ page: searchPage }),
  component: CreatedHistoryScreen,
});

/**
 * 出品履歴。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#履歴
 */
function CreatedHistoryScreen() {
  const messages = useMessages(historyMessages);
  const { createdHistory, createAuction } = useMessages(layoutMessages);
  const navigate = Route.useNavigate();
  const { page } = Route.useSearch();
  const createdCount = useLocation({ select: ({ state }) => state.createdAuctionCount });
  const auctions = useQuery(pageQuery<AuctionSummary>("session", "/me/auctions", { page }));

  return (
    <>
      <HistoryHeading
        action={
          <ButtonLink href="/auctions/new">
            <Plus aria-hidden="true" />
            {createAuction}
          </ButtonLink>
        }
        title={createdHistory}
      />
      {createdCount !== undefined && (
        <div className="mb-4">
          <Notice isFocused status="success">
            {messages.created(formatNumber(createdCount))}
          </Notice>
        </div>
      )}
      <PagedResult
        emptyMessage={messages.noCreatedAuctions}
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
              />
            ))}
          </AuctionCardList>
        )}
      </PagedResult>
    </>
  );
}
