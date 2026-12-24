import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import type { Settlement } from "../../../shared/contracts/settlements.ts";
import { apiPath } from "../../api/api-client.ts";
import { useViewerUser } from "../../auth/viewer.tsx";
import { TextLink } from "../../components/app-link.tsx";
import { BackLink } from "../../components/back-link.tsx";
import { ClaimFacts } from "../../components/claims/claim-facts.tsx";
import { ClaimIssue } from "../../components/claims/claim-issue.tsx";
import { DateTime } from "../../components/date-time.tsx";
import { PageHeading, Section, SummaryList } from "../../components/panel.tsx";
import { QueryResult } from "../../components/query-result.tsx";
import { PartnerReview, type ReviewPartner } from "../../components/reviews/partner-review.tsx";
import { BadgeCopyButton } from "../../components/settlements/badge-copy-button.tsx";
import { RequiredAmounts, WinnerTable } from "../../components/settlements/settlement-amounts.tsx";
import { SettlementStatusChip } from "../../components/settlements/settlement-status-chip.tsx";
import { SettlementStatusNotice } from "../../components/settlements/settlement-status-notice.tsx";
import { UserLink } from "../../components/user-name.tsx";
import { useMessages } from "../../i18n/language.ts";
import { claimMessages } from "../../i18n/messages/claim-messages.ts";
import { layoutMessages } from "../../i18n/messages/layout-messages.ts";
import { reviewMessages } from "../../i18n/messages/review-messages.ts";
import { settlementMessages } from "../../i18n/messages/settlement-messages.ts";
import { dataQuery } from "../../query/api-query.ts";

/** 精算中に、最新の状態を取り直す間隔。 */
const REFETCH_INTERVAL_MILLISECONDS = 5_000;

export const Route = createFileRoute("/settlements/$settlementId")({
  staticData: { access: "user", navigationPath: "/me/histories/settlements" },
  component: SettlementScreen,
});

/**
 * 精算の画面。精算の状態と、確定した後の落札証明・相互評価を表示する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#精算の画面とapi
 */
function SettlementScreen() {
  const { settlementId } = Route.useParams();
  const { settlementHistory } = useMessages(layoutMessages);
  const settlement = useQuery({
    ...dataQuery<Settlement>("session", apiPath`/settlements/${settlementId}`),
    refetchInterval: ({ state }) =>
      state.data?.data.status === "DEBITING" && REFETCH_INTERVAL_MILLISECONDS,
  });

  return (
    <div className="mx-auto max-w-190">
      <BackLink href="/me/histories/settlements">{settlementHistory}</BackLink>
      <QueryResult query={settlement}>
        {/* 別の精算へ移ったときは、発行した証明コードと評価の入力を残さない。 */}
        {(data) => <SettlementContent key={settlementId} settlement={data} />}
      </QueryResult>
    </div>
  );
}

// --------------------------------------------------

function SettlementContent({ settlement }: { settlement: Settlement }) {
  const viewer = useViewerUser();
  const messages = useMessages(settlementMessages);
  const { terms, kinds } = messages;
  const { title: claimTitle } = useMessages(claimMessages);
  const { status, seller, winners, settlementId, auctionId, debitedAt } = settlement;
  const isSeller = viewer.userId === seller.userId;
  const [firstWinner, ...otherWinners] = winners;

  return (
    <>
      <PageHeading
        action={
          <output>
            <SettlementStatusChip status={status} />
          </output>
        }
      >
        <span className="wrap-anywhere">{settlement.auctionTitle}</span>
      </PageHeading>
      <div className="grid grid-cols-1 gap-7">
        <SettlementStatusNotice isSeller={isSeller} settlement={settlement} />
        {firstWinner && (
          <Section title={isSeller ? claimTitle : messages.amounts}>
            {isSeller ? (
              <WinnerTable winners={[firstWinner, ...otherWinners]} />
            ) : (
              <RequiredAmounts winner={firstWinner} />
            )}
          </Section>
        )}
        {status === "SETTLED" && firstWinner && debitedAt && (
          <>
            {!isSeller && (
              <OwnClaim debitedAt={debitedAt} settlement={settlement} winner={firstWinner} />
            )}
            <Reviews
              partners={
                isSeller
                  ? winners.map((winner) => ({ ...winner, winnerUserId: winner.userId }))
                  : [{ ...firstWinner, ...seller, winnerUserId: firstWinner.userId }]
              }
              settlementId={settlementId}
            />
          </>
        )}
        <Section title={messages.information}>
          <SummaryList
            items={[
              { term: terms.kind, detail: settlement.isBuyNow ? kinds.buyNow : kinds.closing },
              { term: terms.seller, detail: <UserLink {...seller} /> },
              ...(debitedAt
                ? [{ term: terms.settledAt, detail: <DateTime value={debitedAt} /> }]
                : []),
              { term: terms.settlementId, detail: <code>{settlementId}</code> },
              {
                term: terms.auctionId,
                detail: (
                  <TextLink href={apiPath`/auctions/${auctionId}`}>
                    <code>{auctionId}</code>
                  </TextLink>
                ),
              },
            ]}
          />
        </Section>
      </div>
    </>
  );
}

/** 落札者・購入者本人の落札証明。対面の受け渡しでは、この表示を出品者に見せる。 */
function OwnClaim({
  settlement: { settlementId, auctionId, auctionTitle, seller },
  winner,
  debitedAt,
}: {
  settlement: Settlement;
  winner: Settlement["winners"][number];
  debitedAt: string;
}) {
  return (
    <Section title={useMessages(claimMessages).title}>
      <div className="grid grid-cols-1 gap-4">
        <ClaimFacts
          claim={{
            auctionId,
            auctionTitle,
            debitedAt,
            quantity: winner.quantity,
            sellerName: seller.name,
            winnerName: winner.name,
          }}
        />
        <ClaimIssue settlementId={settlementId} />
        <BadgeCopyButton auctionId={auctionId} winnerUserId={winner.userId} />
      </div>
    </Section>
  );
}

function Reviews({ settlementId, partners }: { settlementId: string; partners: ReviewPartner[] }) {
  return (
    <Section title={useMessages(reviewMessages).title}>
      <ul className="bg-surface-secondary divide-separator divide-y rounded-3xl">
        {partners.map((partner) => (
          <PartnerReview
            isInitiallyOpen={partners.length === 1}
            key={partner.userId}
            partner={partner}
            settlementId={settlementId}
          />
        ))}
      </ul>
    </Section>
  );
}
