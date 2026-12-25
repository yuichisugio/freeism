import type { ReactNode } from "react";

import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { auctionDetailMessages } from "../../i18n/messages/auction-detail-messages.ts";
import { Amount } from "../amount.tsx";
import { DateTime } from "../date-time.tsx";
import { RemainingTime } from "../remaining-time.tsx";

/** 現在価格・残り時間・残り数量・即決価格。 */
export function AuctionFacts({ auction }: { auction: AuctionDetail }) {
  const { facts, settings } = useMessages(auctionDetailMessages);
  const { status, startsAt, endsAt, buyNowPending, buyNowPrice } = auction;
  const isScheduled = status === "SCHEDULED";
  // 売り切れたときは`endsAt`より前に終わるため、終わった日時としては示さない。
  const isSoldOut = status === "CLOSING" && auction.remainingQuantity === 0;
  const endTerm = isSoldOut ? facts.scheduledEnd : settings.endsAt;
  return (
    <dl className="bg-surface-secondary grid grid-cols-2 gap-x-4 gap-y-3.5 rounded-3xl p-4.5 min-[960px]:grid-cols-4">
      <Fact term={facts.currentPrice}>
        <Amount size="md" value={auction.currentPrice} />
      </Fact>
      <Fact term={status === "OPEN" ? facts.remainingTime : facts.status}>
        <div className="text-[17px]">
          <RemainingTime
            endsAt={endsAt}
            isBuyNowPending={buyNowPending}
            startsAt={startsAt}
            status={status}
          />
        </div>
        {status !== "CANCELLED" && (
          <p className="text-muted text-[13px] font-normal">
            {isScheduled ? settings.startsAt : endTerm}{" "}
            <DateTime value={isScheduled ? startsAt : endsAt} />
          </p>
        )}
      </Fact>
      <Fact term={facts.remainingQuantity}>
        <span className="text-[17px] tabular-nums">
          {facts.quantity(formatNumber(auction.remainingQuantity), formatNumber(auction.quantity))}
        </span>
      </Fact>
      <Fact term={facts.buyNowPrice}>
        {buyNowPrice === null ? facts.none : <Amount size="md" value={buyNowPrice} />}
      </Fact>
    </dl>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted text-[13px]">{term}</dt>
      <dd className="font-semibold">{children}</dd>
    </div>
  );
}
