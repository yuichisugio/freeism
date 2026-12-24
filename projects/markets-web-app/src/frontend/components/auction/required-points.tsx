import { useQuery } from "@tanstack/react-query";

import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import type { PointBalance } from "../../../shared/contracts/points-connections.ts";
import { type Decimal, normalizeAmount } from "../../../shared/utils/amount.ts";
import { calculateRequiredAmounts, calculateShortage } from "../../../shared/utils/price.ts";
import { apiPath } from "../../api/api-client.ts";
import { useMessages } from "../../i18n/language.ts";
import { auctionDetailMessages } from "../../i18n/messages/auction-detail-messages.ts";
import { dataQuery } from "../../query/api-query.ts";
import { Amount } from "../amount.tsx";
import { QueryResult } from "../query-result.tsx";
import { CriterionName } from "./auction-settings.tsx";

/** 支払う可能性がある額。 */
export interface Payment {
  priceTickCount: Decimal;
  quantity: number;
}

/**
 * 支払う名義の、評価軸ごとの残高。支払う額が決まっていれば、必要額と不足額も示す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#必要額の計算
 */
export function RequiredPoints({
  auction: { components, packageTick },
  pointsConnectionId,
  payment,
}: {
  auction: AuctionDetail;
  pointsConnectionId: string;
  payment: Payment | null;
}) {
  const { payer } = useMessages(auctionDetailMessages);
  const balances = useQuery(
    dataQuery<PointBalance[]>(
      "session",
      apiPath`/me/points-connections/${pointsConnectionId}/balances`,
    ),
  );
  const requiredAmounts =
    payment && calculateRequiredAmounts({ ...payment, packageTick, components });
  return (
    <QueryResult query={balances}>
      {(items) => (
        <ul aria-label={payer.balances} className="divide-separator grid divide-y">
          {components.map((component, index) => {
            const balance =
              items.find(
                ({ evaluationCriterionId }) =>
                  evaluationCriterionId === component.evaluationCriterionId,
              )?.balance ?? "0";
            const required = requiredAmounts?.[index]?.requiredAmount;
            const shortage = required && calculateShortage(required, balance);
            return (
              <li className="grid gap-1.5 py-2.5 first:pt-0" key={component.evaluationCriterionId}>
                <CriterionName {...component} />
                <dl className="grid grid-cols-3 gap-2 text-[13px]">
                  {required && <Item term={payer.required} value={normalizeAmount(required)} />}
                  <Item term={payer.balance} value={balance} />
                  {shortage && (
                    <Item
                      isDanger={shortage.gt(0)}
                      term={payer.shortage}
                      value={normalizeAmount(shortage)}
                    />
                  )}
                </dl>
              </li>
            );
          })}
        </ul>
      )}
    </QueryResult>
  );
}

function Item({
  term,
  value,
  isDanger = false,
}: {
  term: string;
  value: string;
  isDanger?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted">{term}</dt>
      <dd className={isDanger ? "text-danger font-semibold" : undefined}>
        <Amount value={value} />
      </dd>
    </div>
  );
}
