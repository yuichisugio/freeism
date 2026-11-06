import { createFileRoute } from "@tanstack/react-router";

import { PendingPage } from "../../components/pending-page";
import { useMessages } from "../../i18n/messages";

export const Route = createFileRoute("/settings/managed")({
  component: ManagedPage,
});

/**
 * 管理対象の一覧の画面。
 * ホームの管理対象の導線の移動先とする。
 */
function ManagedPage() {
  return <PendingPage title={useMessages().pageTitles.managed} />;
}
