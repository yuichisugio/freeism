import { useMessages } from "../../i18n/language.ts";
import { listingMessages } from "../../i18n/messages/listing-messages.ts";
import { LinkTabs } from "../link-tabs.tsx";
import { PageHeading } from "../panel.tsx";

/** 出品の画面の見出しと、フォームとCSVの切替。 */
export function ListingHeading() {
  const { title, methods } = useMessages(listingMessages);
  return (
    <>
      <PageHeading>{title}</PageHeading>
      <LinkTabs
        items={[
          { href: "/auctions/new", label: methods.form },
          { href: "/auctions/import", label: methods.csv },
        ]}
        label={methods.label}
      />
    </>
  );
}
