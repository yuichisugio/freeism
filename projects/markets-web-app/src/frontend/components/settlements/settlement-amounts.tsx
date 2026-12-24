import type { Settlement } from "../../../shared/contracts/settlements.ts";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { settlementMessages } from "../../i18n/messages/settlement-messages.ts";
import { Amount } from "../amount.tsx";
import { DataTable } from "../data-table.tsx";
import { SummaryList } from "../panel.tsx";
import { UserLink } from "../user-name.tsx";

type Winner = Settlement["winners"][number];

/** 出品者に見せる、落札者の全員と、評価軸ごとの必要額。非公開の評価軸は、IDで示す。 */
export function WinnerTable({ winners }: { winners: [Winner, ...Winner[]] }) {
  const { terms, winnersAndAmounts } = useMessages(settlementMessages);
  return (
    <DataTable
      columns={[
        { label: terms.winner },
        { label: terms.unitPrice, isNumber: true },
        { label: terms.quantity, isNumber: true },
        ...winners[0].components.map(({ evaluationCriterionId, name }) => ({
          label: name ?? evaluationCriterionId,
          isNumber: true,
        })),
      ]}
      label={winnersAndAmounts}
      rows={winners.map((winner) => ({
        key: winner.userId,
        cells: [
          <div className="min-w-36" key="winner">
            <UserLink name={winner.name} userId={winner.userId} />
          </div>,
          formatNumber(winner.unitPrice),
          formatNumber(winner.quantity),
          ...winner.components.map(({ requiredAmount }) => formatNumber(requiredAmount)),
        ],
      }))}
    />
  );
}

/** 落札者・購入者に見せる、本人の必要額。 */
export function RequiredAmounts({ winner }: { winner: Winner }) {
  const { terms } = useMessages(settlementMessages);
  return (
    <SummaryList
      items={[
        { term: terms.unitPrice, detail: <Amount value={winner.unitPrice} /> },
        { term: terms.quantity, detail: formatNumber(winner.quantity) },
        ...winner.components.map(({ evaluationCriterionId, name, requiredAmount }) => ({
          term: (
            <>
              {name} <code className="text-xs">{evaluationCriterionId}</code>
            </>
          ),
          detail: <Amount value={requiredAmount} />,
        })),
      ]}
    />
  );
}
