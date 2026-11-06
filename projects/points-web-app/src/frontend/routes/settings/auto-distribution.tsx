import { createFileRoute } from "@tanstack/react-router";

import { PendingPage } from "../../components/pending-page";
import { useMessages } from "../../i18n/messages";
import { searchTextOf } from "../../search-params";

export const Route = createFileRoute("/settings/auto-distribution")({
  validateSearch: (search): { add?: string } => ({ add: searchTextOf(search.add) }),
  component: AutoDistributionPage,
});

/**
 * 公式パッケージと自動分配の設定の画面。
 * パッケージのプロフィールの「公式パッケージに追加」の移動先とし、`add`に追加するパッケージのIDを受け取る。
 */
function AutoDistributionPage() {
  return <PendingPage title={useMessages().pageTitles.autoDistribution} />;
}
