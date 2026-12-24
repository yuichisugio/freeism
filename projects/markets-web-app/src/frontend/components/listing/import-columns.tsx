import type { auctionFieldSchemas } from "../../../shared/schemas/auction.ts";
import { useMessages } from "../../i18n/language.ts";
import { listingMessages } from "../../i18n/messages/listing-messages.ts";
import { DataTable } from "../data-table.tsx";
import { Section } from "../panel.tsx";

/**
 * CSVの列名と、値の書き方の案内。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csv出品
 */
export function ImportColumns() {
  const { csv } = useMessages(listingMessages);
  const { required, eitherRequired, optional, contents } = csv;
  const columns: Record<keyof typeof auctionFieldSchemas, [requirement: string, content: string]> =
    {
      title: [required, contents.title],
      description: [optional, contents.description],
      externalUrls: [optional, contents.externalUrls],
      pointsConnectionId: [required, contents.pointsConnectionId],
      pointPackages: [eitherRequired, contents.points],
      evaluationCriteria: [eitherRequired, contents.points],
      quantity: [required, contents.quantity],
      startsAt: [required, "2026-12-25T10:00:00+09:00"],
      endsAt: [required, "2027-01-01T10:00:00+09:00"],
      buyNowPrice: [optional, contents.buyNowPrice],
      extensionThresholdSeconds: [optional, contents.seconds],
      extensionDurationSeconds: [optional, contents.seconds],
      maxExtensions: [optional, contents.maxExtensions],
    };
  return (
    <Section title={csv.columns}>
      <DataTable
        columns={[{ label: csv.columnName }, { label: csv.requirement }, { label: csv.content }]}
        label={csv.columns}
        rows={Object.entries(columns).map(([name, [requirement, content]]) => ({
          key: name,
          cells: [
            <code key="name">{name}</code>,
            <span className="whitespace-nowrap" key="requirement">
              {requirement}
            </span>,
            content,
          ],
        }))}
      />
    </Section>
  );
}
