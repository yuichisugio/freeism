import { useQuery } from "@tanstack/react-query";
import { createFileRoute, linkOptions } from "@tanstack/react-router";

import { AnnouncementsPanel } from "../../../components/announcements";
import { CriterionSettingsPanel } from "../../../components/manage/criterion-settings";
import { DirectEvaluationsPanel } from "../../../components/manage/direct-evaluations";
import { EvaluationResultsPanel } from "../../../components/manage/evaluation-results";
import { ExchangeRateSettingsPanel } from "../../../components/manage/exchange-rate-settings";
import type { LinkTab } from "../../../components/link-tabs";
import { ManageLayout } from "../../../components/manage/manage-layout";
import { MonthlySettingsPanel } from "../../../components/manage/monthly-settings";
import { TargetAdmins } from "../../../components/manage/target-admins";
import { SignInGate } from "../../../components/sign-in-gate";
import { type Messages, useMessages } from "../../../i18n/messages";
import { managedCriterionQueryOptions } from "../../../query/management-queries";
import { searchChoiceOf, searchPageOf, searchTextOf } from "../../../search-params";

/**
 * 評価軸の管理画面のタブ。
 * 既定のタブ（`settings`）はURLに書かない。
 */
const CRITERION_MANAGE_TABS = [
  "settings",
  "direct-evaluations",
  "evaluations",
  "monthly",
  "exchange-rates",
  "admins",
  "announcements",
] as const;

/**
 * 評価軸の管理画面のタブの型。
 */
type CriterionManageTab = (typeof CRITERION_MANAGE_TABS)[number];

/**
 * 評価軸の管理画面のクエリ。
 * `page`は選んだタブの一覧のページ、`month`は評価結果の評価対象月の絞り込みとする。
 * 絞り込みの形の誤りは、評価結果の取得の失敗（`422`）として示すため、ここでは捨てない。
 * `entry`・`actor`・`requestId`は、評価結果の初回履歴ID・操作者・通信IDの絞り込みとする。
 */
interface CriterionManageSearch {
  tab?: Exclude<CriterionManageTab, "settings">;
  page?: number;
  month?: string;
  entry?: string;
  actor?: string;
  requestId?: string;
}

export const Route = createFileRoute("/criteria/$evaluationCriterionId/manage")({
  validateSearch: (search): CriterionManageSearch => {
    const tab = searchChoiceOf(search.tab, CRITERION_MANAGE_TABS);
    return {
      tab: tab === "settings" ? undefined : tab,
      page: searchPageOf(search.page),
      month: searchTextOf(search.month),
      entry: searchTextOf(search.entry),
      actor: searchTextOf(search.actor),
      requestId: searchTextOf(search.requestId),
    };
  },
  component: CriterionManagePage,
});

/**
 * タブの見出し。
 */
function tabLabelOf(tab: CriterionManageTab, messages: Messages): string {
  return messages.criterionManage.tabs[tab];
}

/**
 * 評価軸の管理画面。
 * 設定・直接評価の登録・評価結果・月別評価方式・交換倍率・管理者・お知らせを、`tab`のクエリで選ぶタブに分ける。
 * 評価軸の詳細は本人のセッションで取得し、管理者には非公開の評価軸と人物も表示する。
 * 月別評価方式のタブでは、詳細の取得で月別設定のページも求める。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 * @see ./manage.test.tsx
 */
function CriterionManagePage() {
  const messages = useMessages();
  return (
    <SignInGate title={messages.pageTitles.criterionManage}>
      {(user) => <CriterionManage userId={user.id} />}
    </SignInGate>
  );
}

/**
 * ログイン中の本人の、評価軸の管理画面の本文。
 */
function CriterionManage({ userId }: Readonly<{ userId: string }>) {
  const messages = useMessages();
  const { evaluationCriterionId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const selectedTab: CriterionManageTab = search.tab ?? "settings";
  const isMonthly = selectedTab === "monthly";
  const criterion = useQuery(
    managedCriterionQueryOptions(evaluationCriterionId, isMonthly ? { page: search.page } : {}),
  );
  const tabs: LinkTab<CriterionManageTab>[] = CRITERION_MANAGE_TABS.map((tab) => ({
    id: tab,
    label: tabLabelOf(tab, messages),
    href: linkOptions({
      to: "/criteria/$evaluationCriterionId/manage",
      params: { evaluationCriterionId },
      search: tab === "settings" ? {} : { tab },
    }),
  }));
  return (
    <ManageLayout
      title={messages.pageTitles.criterionManage}
      type="criterion"
      profileLink={linkOptions({
        to: "/criteria/$evaluationCriterionId",
        params: { evaluationCriterionId },
      })}
      query={criterion}
      tabs={tabs}
      selectedTab={selectedTab}
    >
      {(data, meta) => {
        switch (selectedTab) {
          case "settings":
            return <CriterionSettingsPanel criterion={data} />;
          case "direct-evaluations":
            return <DirectEvaluationsPanel userId={userId} criterion={data} />;
          case "evaluations":
            return <EvaluationResultsPanel criterion={data} />;
          case "monthly":
            return <MonthlySettingsPanel userId={userId} criterion={data} meta={meta} />;
          case "exchange-rates":
            return <ExchangeRateSettingsPanel userId={userId} criterion={data} />;
          case "admins":
            return (
              <TargetAdmins
                path={`/evaluation-criteria/${encodeURIComponent(data.id)}`}
                admins={data.admins}
                userId={userId}
                onLeft={() => navigate({ to: "/settings/managed" })}
              />
            );
          case "announcements":
            return (
              <AnnouncementsPanel
                userId={userId}
                target={{ targetType: "EVALUATION_CRITERION", targetId: data.id }}
                page={search.page ?? 1}
                onPageChange={(page) =>
                  void navigate({
                    search: (previous) => ({ ...previous, page: page === 1 ? undefined : page }),
                    resetScroll: false,
                  })
                }
              />
            );
        }
      }}
    </ManageLayout>
  );
}
