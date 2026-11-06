import { createFileRoute } from "@tanstack/react-router";

import { PendingPage } from "../../../components/pending-page";
import { useMessages } from "../../../i18n/messages";

export const Route = createFileRoute("/criteria/$evaluationCriterionId/manage")({
  component: CriterionManagePage,
});

/**
 * 評価軸の管理画面。
 * 評価軸のプロフィールと検索結果の、管理者への導線の移動先とする。
 */
function CriterionManagePage() {
  return <PendingPage title={useMessages().pageTitles.criterionManage} />;
}
