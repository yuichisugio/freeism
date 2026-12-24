import { Chip } from "@heroui/react";

import { useMessages } from "../../i18n/messages";

/**
 * 未受領の印。
 */
export function UnclaimedChip() {
  return (
    <Chip size="sm" color="warning" className="whitespace-nowrap">
      {useMessages().directEvaluations.receiptStatuses.UNCLAIMED}
    </Chip>
  );
}

/**
 * 受領状態の表示。
 * 本人の対応を待つ未受領だけを、注意の色で示す。
 */
export function ReceiptStatus({ status }: Readonly<{ status: "RECEIVED" | "UNCLAIMED" }>) {
  const messages = useMessages();
  return status === "UNCLAIMED" ? (
    <UnclaimedChip />
  ) : (
    <span className="whitespace-nowrap">{messages.directEvaluations.receiptStatuses.RECEIVED}</span>
  );
}
