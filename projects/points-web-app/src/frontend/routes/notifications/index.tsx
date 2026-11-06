import { createFileRoute } from "@tanstack/react-router";

import { PendingPage } from "../../components/pending-page";
import { useMessages } from "../../i18n/messages";

export const Route = createFileRoute("/notifications/")({
  component: NotificationsPage,
});

/**
 * 通知の一覧の画面。
 * ヘッダーの通知のベルとホームのお知らせの移動先とする。
 */
function NotificationsPage() {
  return <PendingPage title={useMessages().pageTitles.notifications} />;
}
