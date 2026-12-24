import type { Claim } from "../../../shared/contracts/claims.ts";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { claimMessages } from "../../i18n/messages/claim-messages.ts";
import { DateTime } from "../date-time.tsx";
import { SummaryList } from "../panel.tsx";
import { useDisplayName } from "../user-name.tsx";

/**
 * 落札証明の内容。精算の画面と、検証した証明の画面で使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#落札証明
 */
export function ClaimFacts({
  claim: { auctionTitle, quantity, debitedAt, sellerName, winnerName, auctionId },
}: {
  claim: Omit<Claim, "claimId" | "isSeller">;
}) {
  const messages = useMessages(claimMessages);
  const displayName = useDisplayName();
  const { terms } = messages;
  return (
    <SummaryList
      items={[
        { term: terms.auctionTitle, detail: auctionTitle },
        { term: terms.quantity, detail: messages.quantity(formatNumber(quantity)) },
        { term: terms.settledAt, detail: <DateTime value={debitedAt} /> },
        { term: terms.seller, detail: displayName(sellerName) },
        { term: terms.winner, detail: displayName(winnerName) },
        { term: terms.auctionId, detail: <code>{auctionId}</code> },
      ]}
    />
  );
}
