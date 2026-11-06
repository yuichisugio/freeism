import { createFileRoute } from "@tanstack/react-router";

import { PendingPage } from "../../../components/pending-page";
import { useMessages } from "../../../i18n/messages";

export const Route = createFileRoute("/package/$pointPackageId/manage")({
  component: PackageManagePage,
});

/**
 * パッケージの管理画面。
 * パッケージのプロフィールと検索結果の、管理者への導線の移動先とする。
 */
function PackageManagePage() {
  return <PendingPage title={useMessages().pageTitles.packageManage} />;
}
