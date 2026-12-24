import type { ReactNode } from "react";

import { useMessages } from "../../i18n/language.ts";
import { historyMessages } from "../../i18n/messages/history-messages.ts";
import { layoutMessages } from "../../i18n/messages/layout-messages.ts";
import { LinkTabs } from "../link-tabs.tsx";
import { PageHeading } from "../panel.tsx";

/**
 * 3つの履歴に共通する、見出しと切替のタブ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#履歴
 */
export function HistoryHeading({ title, action }: { title: string; action?: ReactNode }) {
  const { tabs } = useMessages(historyMessages);
  const messages = useMessages(layoutMessages);
  return (
    <>
      <PageHeading action={action}>{title}</PageHeading>
      <LinkTabs
        items={[
          { href: "/me/histories/created", label: messages.createdHistory },
          { href: "/me/histories/bids", label: messages.bidHistory },
          { href: "/me/histories/settlements", label: messages.settlementHistory },
        ]}
        label={tabs}
      />
    </>
  );
}
