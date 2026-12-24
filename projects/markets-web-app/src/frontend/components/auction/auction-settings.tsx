import type { ReactNode } from "react";

import type { AuctionDetail } from "../../../shared/contracts/auctions.ts";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { auctionDetailMessages } from "../../i18n/messages/auction-detail-messages.ts";
import { Amount } from "../amount.tsx";
import { CopyButton } from "../copy-button.tsx";
import { DataTable } from "../data-table.tsx";
import { DateTime } from "../date-time.tsx";
import { CriterionBar, IdentityMark } from "../identity-mark.tsx";
import { Panel } from "../panel.tsx";

/** 支払うポイントの、評価軸ごとの割合と最小単位。 */
export function CriterionTable({ components }: Pick<AuctionDetail, "components">) {
  const { criteria } = useMessages(auctionDetailMessages);
  return (
    <div className="grid gap-3">
      <CriterionBar criteria={components} />
      <DataTable
        columns={[
          { label: criteria.criterion },
          { label: criteria.weight, isNumber: true },
          { label: criteria.minimumUnit, isNumber: true },
        ]}
        label={criteria.title}
        rows={components.map((component) => ({
          key: component.evaluationCriterionId,
          cells: [
            <CriterionName key="name" {...component} />,
            formatNumber(component.weight),
            <Amount key="unit" value={component.minimumUnit} />,
          ],
        }))}
      />
    </div>
  );
}

/** 評価軸の印・名前・ID。非公開の評価軸は、IDだけを示す。 */
export function CriterionName({
  evaluationCriterionId,
  name,
}: {
  evaluationCriterionId: string;
  name: string | null;
}) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <IdentityMark id={evaluationCriterionId} name={name} size="sm" />
      <span className="min-w-0 wrap-anywhere">
        {name && <span className="font-semibold">{name} </span>}
        <code className="text-muted text-xs">{evaluationCriterionId}</code>
      </span>
    </span>
  );
}

/** 落札価格の決まり方の説明。 */
export function PriceRule() {
  const { priceRule } = useMessages(auctionDetailMessages);
  return (
    <ul className="grid list-disc gap-1 pl-5">
      {priceRule.items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  );
}

/** 出品者が決めた設定。 */
export function AuctionSettings({ auction }: { auction: AuctionDetail }) {
  const { settings, quantityOf } = useMessages(auctionDetailMessages);
  const { extensionThresholdSeconds, extensionDurationSeconds, maxExtensions } = auction;
  const items: [string, ReactNode][] = [
    [settings.startsAt, <DateTime key="startsAt" value={auction.startsAt} />],
    [settings.endsAt, <DateTime key="endsAt" value={auction.endsAt} />],
    [settings.timeZone, new Intl.DateTimeFormat().resolvedOptions().timeZone],
    [
      settings.extension,
      extensionThresholdSeconds && extensionDurationSeconds && maxExtensions ? (
        <>
          <p>
            {settings.extensionRule(
              formatNumber(extensionThresholdSeconds),
              formatNumber(extensionDurationSeconds),
              formatNumber(maxExtensions),
            )}
          </p>
          <p className="text-muted">
            {settings.extensionCount(formatNumber(auction.extensionCount))}
          </p>
        </>
      ) : (
        settings.none
      ),
    ],
    [settings.quantity, quantityOf(formatNumber(auction.quantity))],
    [settings.packageTick, <Amount key="packageTick" value={auction.packageTick} />],
    ...(auction.packageNames.length > 0
      ? [
          [
            settings.packages,
            auction.packageNames.map((name) => <p key={name}>{name}</p>),
          ] satisfies [string, ReactNode],
        ]
      : []),
    [settings.purchaseMethod, settings.consumption],
    [settings.provider, auction.providerDisplayName],
    [
      settings.auctionId,
      <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1" key="auctionId">
        <code className="wrap-anywhere">{auction.auctionId}</code>
        <CopyButton text={auction.auctionId}>{settings.copyAuctionId}</CopyButton>
      </span>,
    ],
  ];
  return (
    <Panel>
      <dl className="wide:grid-cols-[max-content_minmax(0,1fr)] grid items-baseline gap-x-6 gap-y-2 max-wide:gap-y-0.5">
        {items.map(([term, detail]) => (
          <div className="contents" key={term}>
            <dt className="text-muted">{term}</dt>
            <dd className="wrap-anywhere max-wide:mb-2">{detail}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
