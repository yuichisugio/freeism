import { Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useRef } from "react";

import type { AuctionSummary } from "../../../shared/contracts/auctions.ts";
import { useLogin } from "../../auth/login-modal.tsx";
import { useViewer } from "../../auth/viewer.tsx";
import { ButtonLink } from "../../components/app-link.tsx";
import { AuctionCard, AuctionCardList } from "../../components/auction-card.tsx";
import { AuctionFilters } from "../../components/auction-list/auction-filters.tsx";
import {
  type AuctionSearch,
  auctionSearchSchema,
  toListRequest,
} from "../../components/auction-list/auction-search.ts";
import { LoadFailure } from "../../components/failure-notice.tsx";
import { PagedResult } from "../../components/paged-result.tsx";
import { PageHeading } from "../../components/panel.tsx";
import { EmptyMessage } from "../../components/query-result.tsx";
import { WatchButton } from "../../components/watch-button.tsx";
import { useMessages } from "../../i18n/language.ts";
import { auctionListMessages } from "../../i18n/messages/auction-list-messages.ts";
import { authMessages } from "../../i18n/messages/auth-messages.ts";
import { layoutMessages } from "../../i18n/messages/layout-messages.ts";
import { pageQuery } from "../../query/api-query.ts";

export const Route = createFileRoute("/auctions/")({
  validateSearch: auctionSearchSchema,
  component: AuctionsScreen,
});

/**
 * オークションの一覧。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#オークション一覧
 */
function AuctionsScreen() {
  const messages = useMessages(auctionListMessages);
  const { createAuction } = useMessages(layoutMessages);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const viewer = useViewer();
  const auctions = useQuery({
    ...pageQuery<AuctionSummary>("public", "/auctions", toListRequest(search)),
    // ウォッチリストは本人のものだけのため、ログインを確かめてから取得する。
    enabled: !search.watched || viewer.status === "user",
  });

  // 押した星がカードごとなくなった後に、フォーカスを移す先。
  const listRef = useRef<HTMLElement>(null);
  const focusList = () => listRef.current?.focus();

  const changeSearch = (nextSearch: AuctionSearch) =>
    void navigate({ search: nextSearch, resetScroll: false });

  return (
    <>
      <PageHeading
        action={
          viewer.status === "user" && (
            <ButtonLink href="/auctions/new">
              <Plus aria-hidden="true" />
              {createAuction}
            </ButtonLink>
          )
        }
      >
        {messages.title}
      </PageHeading>
      <AuctionFilters
        onChange={(filter) => changeSearch({ ...filter, page: undefined })}
        search={search}
      />
      <section aria-label={messages.title} ref={listRef} tabIndex={-1}>
        {search.watched && viewer.status === "guest" ? (
          <WatchlistLogin />
        ) : search.watched && viewer.status === "failed" ? (
          <LoadFailure
            error={viewer.error}
            isReloading={viewer.isReloading}
            onReload={viewer.reload}
          />
        ) : (
          <PagedResult
            emptyMessage={messages.empty}
            onPageChange={(page) => changeSearch({ ...search, page })}
            query={auctions}
          >
            {(items) => (
              <AuctionCardList>
                {items.map((auction) => (
                  <AuctionCard
                    // ウォッチリストだけの一覧では、星を外したカードがなくなる。
                    action={
                      <WatchButton {...auction} onLeave={search.watched ? focusList : undefined} />
                    }
                    auction={auction}
                    key={auction.auctionId}
                  />
                ))}
              </AuctionCardList>
            )}
          </PagedResult>
        )}
      </section>
    </>
  );
}

function WatchlistLogin() {
  const { watchlistLogin } = useMessages(auctionListMessages);
  const { login } = useMessages(authMessages);
  const openLogin = useLogin();
  return (
    <EmptyMessage>
      <p>{watchlistLogin}</p>
      <Button onPress={() => openLogin()}>{login}</Button>
    </EmptyMessage>
  );
}
