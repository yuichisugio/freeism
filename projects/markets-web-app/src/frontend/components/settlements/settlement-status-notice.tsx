import { Spinner } from "@heroui/react";

import type { Settlement } from "../../../shared/contracts/settlements.ts";
import { useMessages } from "../../i18n/language.ts";
import { settlementMessages } from "../../i18n/messages/settlement-messages.ts";
import { TextLink } from "../app-link.tsx";
import { Notice } from "../notice.tsx";

/**
 * 精算の状態ごとの案内。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#精算の画面とapi
 */
export function SettlementStatusNotice({
  settlement: { settlementId, status, winners, myRejectionReason },
  isSeller,
}: {
  settlement: Settlement;
  isSeller: boolean;
}) {
  const messages = useMessages(settlementMessages);
  switch (status) {
    case "DEBITING":
      return (
        <output className="bg-default flex items-center gap-3 rounded-[18px] p-4">
          <Spinner aria-hidden="true" color="current" size="sm" />
          {messages.debiting}
        </output>
      );
    case "SETTLED":
      return winners.length === 0 && <Notice status="warning">{messages.noWinners}</Notice>;
    case "SETTLEMENT_FAILED":
      return (
        <Notice status="danger">
          <p>{messages.failed}</p>
          {!isSeller && (
            <>
              <p>{messages.checkPoints}</p>
              <p>
                {messages.contact.before}
                <TextLink href="/privacy#contact">{messages.contact.link}</TextLink>
                {messages.contact.after}
              </p>
              <p>
                {messages.terms.settlementId} <code>{settlementId}</code>
              </p>
            </>
          )}
        </Notice>
      );
    case "FAILED_RESTORED":
      return (
        <Notice status="danger">
          <p>{messages.restored}</p>
          {myRejectionReason && (
            <p>{messages.reason(messages.rejectionReasons[myRejectionReason])}</p>
          )}
        </Notice>
      );
  }
}
