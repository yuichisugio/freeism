import { createFileRoute } from "@tanstack/react-router";

import { PendingPage } from "../../components/pending-page";
import { useMessages } from "../../i18n/messages";

export const Route = createFileRoute("/settings/connections")({
  component: ConnectionsPage,
});

/**
 * Accounts連携の画面。
 * ホームの受領の案内の移動先とする。
 */
function ConnectionsPage() {
  return <PendingPage title={useMessages().pageTitles.connections} />;
}
