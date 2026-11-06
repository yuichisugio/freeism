import { createFileRoute } from "@tanstack/react-router";

import { PendingPage } from "../../components/pending-page";
import { useMessages } from "../../i18n/messages";
import { searchTextOf } from "../../search-params";

export const Route = createFileRoute("/settings/exchange")({
  validateSearch: (search): { source?: string; target?: string } => ({
    source: searchTextOf(search.source),
    target: searchTextOf(search.target),
  }),
  component: ExchangePage,
});

/**
 * ポイントの交換の画面。
 * 評価軸のプロフィールの交換の導線の移動先とし、`source`に交換元、`target`に交換先の評価軸のIDを受け取る。
 */
function ExchangePage() {
  return <PendingPage title={useMessages().pageTitles.exchange} />;
}
