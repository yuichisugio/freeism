import { createFileRoute } from "@tanstack/react-router";

import { PendingPage } from "../../components/pending-page";
import { useMessages } from "../../i18n/messages";
import { searchTextOf } from "../../search-params";

export const Route = createFileRoute("/settings/transfer")({
  validateSearch: (search): { criterion?: string } => ({
    criterion: searchTextOf(search.criterion),
  }),
  component: TransferPage,
});

/**
 * ポイントの譲渡の画面。
 * 評価軸のプロフィールの譲渡の導線の移動先とし、`criterion`に譲渡する評価軸のIDを受け取る。
 */
function TransferPage() {
  return <PendingPage title={useMessages().pageTitles.transfer} />;
}
