import { createFileRoute } from "@tanstack/react-router";

import { PendingPage } from "../components/pending-page";
import { useMessages } from "../i18n/messages";

export const Route = createFileRoute("/search")({
  component: SearchPage,
});

/**
 * 検索の画面。
 * ヘッダーとホームの検索の入口の移動先とする。
 */
function SearchPage() {
  return <PendingPage title={useMessages().pageTitles.search} />;
}
