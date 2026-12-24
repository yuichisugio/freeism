import type { ReactNode } from "react";

import type { SettlementSummary } from "../../../shared/contracts/settlements.ts";
import { apiPath } from "../../api/api-client.ts";
import { useViewerUser } from "../../auth/viewer.tsx";
import { useMessages } from "../../i18n/language.ts";
import { settlementMessages } from "../../i18n/messages/settlement-messages.ts";
import { Amount } from "../amount.tsx";
import { ButtonLink } from "../app-link.tsx";
import { DateTime } from "../date-time.tsx";
import { CriterionRatio } from "../identity-mark.tsx";
import { PriceByQuantity } from "../settlements/price-by-quantity.tsx";
import { SettlementStatusChip } from "../settlements/settlement-status-chip.tsx";
import { UserLink } from "../user-name.tsx";

/**
 * 決済履歴の1件のカード。
 * 精算の画面を開ける本人にだけ、精算の画面へのリンクを置く。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#決済履歴
 */
export function SettlementCard({ settlement }: { settlement: SettlementSummary }) {
  const messages = useMessages(settlementMessages);
  const { terms } = messages;
  const { isBuyNow, status, winners, isWinner, myRejectionReason } = settlement;
  const isSeller = useViewerUser().userId === settlement.seller.userId;

  return (
    <li className="bg-surface-secondary flex flex-col gap-2.5 rounded-3xl p-5">
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <SettlementStatusChip status={status} />
        {isWinner !== null && (
          <span>{isWinner ? (isBuyNow ? messages.bought : messages.won) : messages.notWon}</span>
        )}
      </div>
      <h2 className="text-[17px] leading-normal wrap-anywhere">{settlement.auctionTitle}</h2>
      <dl className="grid gap-1.5 text-[13px]">
        {status === "SETTLED" && (isSeller || isWinner) && (
          <Item term={terms.winner}>
            {winners.length > 0 ? (
              <ul className="grid max-h-60 gap-1 overflow-y-auto">
                {winners.map(({ userId, name, unitPrice, quantity }) => (
                  <li className="flex flex-wrap items-center gap-x-2.5" key={userId}>
                    <UserLink name={name} userId={userId} />
                    <PriceByQuantity price={unitPrice} quantity={quantity} />
                  </li>
                ))}
              </ul>
            ) : (
              messages.noWinners
            )}
          </Item>
        )}
        {myRejectionReason && (
          <Item term={terms.rejectionReason}>
            {messages.rejectionReasons[myRejectionReason]}
            {!isBuyNow &&
              myRejectionReason === "INSUFFICIENT_BALANCE" &&
              ` / ${messages.countedAsBlack}`}
          </Item>
        )}
        <Item term={terms.seller}>
          <UserLink {...settlement.seller} />
        </Item>
        <Item term={terms.kind}>{isBuyNow ? messages.kinds.buyNow : messages.kinds.closing}</Item>
        {settlement.debitedAt && (
          <Item term={terms.settledAt}>
            <DateTime value={settlement.debitedAt} />
          </Item>
        )}
        <Item term={terms.criteria}>
          <CriterionRatio criteria={settlement.components} />
        </Item>
        <Item term={terms.packageTick}>
          <Amount value={settlement.packageTick} />
        </Item>
        <Item term={terms.settlementId}>
          <code>{settlement.settlementId}</code>
        </Item>
        <Item term={terms.auctionId}>
          <code>{settlement.auctionId}</code>
        </Item>
      </dl>
      {settlement.canViewSettlement && (
        <ButtonLink
          aria-label={messages.viewSettlementOf(settlement.auctionTitle)}
          className="mt-auto self-start"
          href={apiPath`/settlements/${settlement.settlementId}`}
          size="sm"
          variant="outline"
        >
          {messages.viewSettlement}
        </ButtonLink>
      )}
    </li>
  );
}

// --------------------------------------------------

function Item({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-2.5">
      <dt className="text-muted">{term}</dt>
      <dd className="wrap-anywhere">{children}</dd>
    </div>
  );
}
