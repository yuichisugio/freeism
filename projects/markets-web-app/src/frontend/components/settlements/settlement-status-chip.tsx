import { Chip } from "@heroui/react";

import type { Settlement } from "../../../shared/contracts/settlements.ts";
import { useMessages } from "../../i18n/language.ts";
import { settlementMessages } from "../../i18n/messages/settlement-messages.ts";

/** 精算の状態の印。成立しなかった精算は、注意の色にする。 */
export function SettlementStatusChip({ status }: Pick<Settlement, "status">) {
  const { statuses } = useMessages(settlementMessages);
  const isFailed = status === "SETTLEMENT_FAILED" || status === "FAILED_RESTORED";
  return (
    <Chip
      className={isFailed ? "bg-warning-soft text-warning-soft-foreground" : "bg-default-hover"}
    >
      {statuses[status]}
    </Chip>
  );
}
