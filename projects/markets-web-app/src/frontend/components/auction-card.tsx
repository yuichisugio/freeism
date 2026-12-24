import { Chip } from "@heroui/react";
import type { ReactNode } from "react";

import type { AuctionSummary } from "../../shared/contracts/auctions.ts";
import { apiPath } from "../api/api-client.ts";
import { formatNumber } from "../i18n/format.ts";
import { useMessages } from "../i18n/language.ts";
import { commonMessages } from "../i18n/messages/common-messages.ts";
import { Amount } from "./amount.tsx";
import { AppLink } from "./app-link.tsx";
import { DateTime } from "./date-time.tsx";
import { CriterionBar, CriterionRatio } from "./identity-mark.tsx";
import { RemainingTime } from "./remaining-time.tsx";
import { UserLink } from "./user-name.tsx";

/** オークションの状態の印。 */
export function AuctionStatusChip({ status }: Pick<AuctionSummary, "status">) {
  const { auctionStatuses } = useMessages(commonMessages);
  const isFinished = status === "CLOSING" || status === "CANCELLED";
  return (
    <Chip className={isFinished ? "text-muted border bg-transparent" : "bg-default-hover"}>
      {auctionStatuses[status]}
    </Chip>
  );
}

/** オークションのカードを並べる一覧。中には`AuctionCard`を置く。 */
export function AuctionCardList({ children }: { children: ReactNode }) {
  return (
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(280px,100%),1fr))] gap-4">
      {children}
    </ul>
  );
}

/**
 * オークションの1件のカード。
 * オークションの一覧・出品履歴・入札履歴で使い、画面ごとの違いは`action`と`children`へ渡す。
 */
export function AuctionCard({
  auction,
  action,
  children,
}: {
  auction: AuctionSummary;
  /** 右上に置く操作。ウォッチリストの星などに使う。 */
  action?: ReactNode;
  /** 価格の下に加える内容。自分の入札などに使う。 */
  children?: ReactNode;
}) {
  const { auctionCard } = useMessages(commonMessages);
  return (
    <li className="bg-surface-secondary relative grid content-start gap-1.5 rounded-3xl p-5">
      <div className="flex min-h-9 items-center gap-2 text-[13px]">
        <AuctionStatusChip status={auction.status} />
        {auction.status !== "CLOSING" && auction.status !== "CANCELLED" && (
          <RemainingTime {...auction} />
        )}
        {/* 題名のリンクをカード全体へ広げるため、ほかの操作はその上に重ねる。 */}
        {/* 操作の失敗の案内は下へ広がるため、出品者よりも上に重ねる。 */}
        {action && <div className="relative z-2 ml-auto">{action}</div>}
      </div>
      <h2 className="text-[17px] leading-normal wrap-anywhere">
        <AppLink
          className="after:absolute after:inset-0 after:rounded-3xl"
          href={apiPath`/auctions/${auction.auctionId}`}
        >
          {auction.title}
        </AppLink>
      </h2>
      {auction.descriptionSummary && (
        <p className="text-muted line-clamp-2 text-[13px] wrap-anywhere">
          {auction.descriptionSummary}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 text-[13px]">
        <div className="relative z-1 min-w-0">
          <UserLink {...auction.seller} />
        </div>
        <span className="text-muted">{auctionCard.quantity(formatNumber(auction.quantity))}</span>
      </div>
      <p className="text-muted text-[13px]">
        <DateTime value={auction.startsAt} /> – <DateTime value={auction.endsAt} />
      </p>
      <div className="flex flex-wrap items-baseline gap-x-2.5">
        <Amount size="lg" value={auction.currentPrice} />
        <span className="text-muted text-[13px]">
          {auction.hasBuyNowPrice ? auctionCard.hasBuyNow : auctionCard.hasNoBuyNow}
        </span>
      </div>
      {children}
      <CriterionBar criteria={auction.components} />
      <CriterionRatio criteria={auction.components} />
    </li>
  );
}
