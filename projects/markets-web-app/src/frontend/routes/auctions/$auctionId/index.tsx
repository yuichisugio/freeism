import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation } from "@tanstack/react-router";
import * as v from "valibot";

import type { AuctionDetail } from "../../../../shared/contracts/auctions.ts";
import { ApiError } from "../../../api/api-client.ts";
import { useViewer } from "../../../auth/viewer.tsx";
import { TextLink } from "../../../components/app-link.tsx";
import { AuctionActions } from "../../../components/auction/auction-actions.tsx";
import { AuctionFacts } from "../../../components/auction/auction-facts.tsx";
import {
  AuctionSettings,
  CriterionTable,
  PriceRule,
} from "../../../components/auction/auction-settings.tsx";
import { BidHistory } from "../../../components/auction/bid-history.tsx";
import { Ranking } from "../../../components/auction/ranking.tsx";
import { TradePanel } from "../../../components/auction/trade-panel.tsx";
import { AuctionStatusChip } from "../../../components/auction-card.tsx";
import { BackLink } from "../../../components/back-link.tsx";
import { NotFoundScreen } from "../../../components/layout/error-screens.tsx";
import { Notice } from "../../../components/notice.tsx";
import { Section } from "../../../components/panel.tsx";
import { QueryResult } from "../../../components/query-result.tsx";
import { UserLink } from "../../../components/user-name.tsx";
import { WatchButton } from "../../../components/watch-button.tsx";
import { useMessages } from "../../../i18n/language.ts";
import { auctionDetailMessages } from "../../../i18n/messages/auction-detail-messages.ts";
import { auctionQuery } from "../../../query/auction.ts";
import { useAuctionUpdates } from "../../../query/auction-updates.ts";
import { searchPage } from "../../../search-params.ts";

export const Route = createFileRoute("/auctions/$auctionId/")({
  validateSearch: v.object({ page: searchPage }),
  component: AuctionScreen,
});

/**
 * オークションの詳細。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#入札
 */
function AuctionScreen() {
  const { auctionId } = Route.useParams();
  const auction = useQuery(auctionQuery(auctionId));
  if (auction.error instanceof ApiError && auction.error.status === 404) return <NotFoundScreen />;
  return (
    <QueryResult query={auction}>
      {(data) => <AuctionContent auction={data} key={auctionId} />}
    </QueryResult>
  );
}

function AuctionContent({ auction }: { auction: AuctionDetail }) {
  const messages = useMessages(auctionDetailMessages);
  const { page } = Route.useSearch();
  const navigate = Route.useNavigate();
  const viewer = useViewer();
  const isUpdated = useLocation({ select: ({ state }) => state.isAuctionUpdated });
  const viewerId = viewer.status === "user" ? viewer.user.userId : null;
  // 終了か取消の後は、変更が届かない。
  const isChanging = auction.status === "SCHEDULED" || auction.status === "OPEN";
  useAuctionUpdates(auction.auctionId, viewerId !== null && isChanging);

  return (
    <>
      <BackLink href="/auctions">{messages.backToAuctions}</BackLink>
      <div className="grid grid-cols-1 gap-x-9 gap-y-6 min-[1100px]:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid content-start gap-3">
          {isUpdated && (
            <Notice isFocused status="success">
              {messages.updated}
            </Notice>
          )}
          <div className="flex items-center gap-2.5 text-[13px]">
            <AuctionStatusChip status={auction.status} />
            <UserLink {...auction.seller} />
            <div className="ml-auto">
              <WatchButton
                auctionId={auction.auctionId}
                isWatched={auction.viewer?.isWatched ?? null}
                title={auction.title}
              />
            </div>
          </div>
          <h1 className="wrap-anywhere">{auction.title}</h1>
          {auction.description ? (
            <p className="max-w-[62ch] wrap-anywhere whitespace-pre-line">{auction.description}</p>
          ) : (
            <p className="text-muted">{messages.noDescription}</p>
          )}
          {auction.externalUrls.length > 0 && (
            <ul className="grid gap-1 text-[13px]">
              {auction.externalUrls.map((url) => (
                <li key={url}>
                  <TextLink className="wrap-anywhere" href={url} rel="noreferrer" target="_blank">
                    {url}
                  </TextLink>
                </li>
              ))}
            </ul>
          )}
          <AuctionActions auction={auction} />
        </div>
        <AuctionFacts auction={auction} />
        <div className="self-start min-[1100px]:sticky min-[1100px]:top-20 min-[1100px]:col-start-2 min-[1100px]:max-h-[calc(100dvh-6rem)] min-[1100px]:-m-1 min-[1100px]:overflow-y-auto min-[1100px]:p-1 min-[1100px]:[scrollbar-width:thin] min-[1100px]:row-span-3 min-[1100px]:row-start-1">
          <TradePanel auction={auction} />
        </div>
        <div className="grid min-w-0 grid-cols-1 content-start gap-7">
          <Section title={messages.ranking.title}>
            <Ranking auction={auction} viewerId={viewerId} />
          </Section>
          <Section title={messages.history.title}>
            <BidHistory
              auction={auction}
              onPageChange={(nextPage) =>
                void navigate({ search: { page: nextPage }, resetScroll: false })
              }
              page={page}
            />
          </Section>
          <Section title={messages.criteria.title}>
            <CriterionTable components={auction.components} />
          </Section>
          <Section title={messages.priceRule.title}>
            <PriceRule />
          </Section>
          <Section title={messages.settings.title}>
            <AuctionSettings auction={auction} />
          </Section>
        </div>
      </div>
    </>
  );
}
