import { useQuery } from "@tanstack/react-query";
import { createFileRoute, linkOptions } from "@tanstack/react-router";

import { AnnouncementsPanel } from "../../../components/announcements";
import type { LinkTab } from "../../../components/link-tabs";
import { ManageLayout } from "../../../components/manage/manage-layout";
import { PackageSettingsPanel } from "../../../components/manage/package-settings";
import { TargetAdmins } from "../../../components/manage/target-admins";
import { SignInGate } from "../../../components/sign-in-gate";
import { useMessages } from "../../../i18n/messages";
import { managedPackageQueryOptions } from "../../../query/management-queries";
import { searchChoiceOf, searchPageOf } from "../../../search-params";

/**
 * パッケージの管理画面のタブ。
 * 既定のタブ（`settings`）はURLに書かない。
 */
const PACKAGE_MANAGE_TABS = ["settings", "admins", "announcements"] as const;

/**
 * パッケージの管理画面のタブの型。
 */
type PackageManageTab = (typeof PACKAGE_MANAGE_TABS)[number];

/**
 * パッケージの管理画面のクエリ。
 * `page`は、お知らせのタブの送信済みの一覧のページとする。
 */
interface PackageManageSearch {
  tab?: Exclude<PackageManageTab, "settings">;
  page?: number;
}

export const Route = createFileRoute("/package/$pointPackageId/manage")({
  validateSearch: (search): PackageManageSearch => {
    const tab = searchChoiceOf(search.tab, PACKAGE_MANAGE_TABS);
    return { tab: tab === "settings" ? undefined : tab, page: searchPageOf(search.page) };
  },
  component: PackageManagePage,
});

/**
 * パッケージの管理画面。
 * 設定（構成・匿名表示の要素・完全削除を含む）・管理者・お知らせを、`tab`のクエリで選ぶタブに分ける。
 * パッケージの詳細は本人のセッションで全構成を取得し、管理者には非公開のパッケージと構成要素のIDも表示する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 * @see ./manage.test.tsx
 */
function PackageManagePage() {
  const messages = useMessages();
  return (
    <SignInGate title={messages.pageTitles.packageManage}>
      {(user) => <PackageManage userId={user.id} />}
    </SignInGate>
  );
}

/**
 * ログイン中の本人の、パッケージの管理画面の本文。
 */
function PackageManage({ userId }: Readonly<{ userId: string }>) {
  const messages = useMessages();
  const { pointPackageId } = Route.useParams();
  const { tab: selectedTab = "settings", page = 1 } = Route.useSearch();
  const navigate = Route.useNavigate();
  const pointPackage = useQuery(managedPackageQueryOptions(pointPackageId));
  const tabs: LinkTab<PackageManageTab>[] = PACKAGE_MANAGE_TABS.map((tab) => ({
    id: tab,
    label: messages.packageManage.tabs[tab],
    href: linkOptions({
      to: "/package/$pointPackageId/manage",
      params: { pointPackageId },
      search: tab === "settings" ? {} : { tab },
    }),
  }));
  return (
    <ManageLayout
      title={messages.pageTitles.packageManage}
      type="package"
      profileLink={linkOptions({ to: "/package/$pointPackageId", params: { pointPackageId } })}
      query={pointPackage}
      tabs={tabs}
      selectedTab={selectedTab}
    >
      {(data) => {
        switch (selectedTab) {
          case "settings":
            return <PackageSettingsPanel pointPackage={data} />;
          case "admins":
            return (
              <TargetAdmins
                path={`/point-packages/${encodeURIComponent(data.id)}`}
                admins={data.admins}
                userId={userId}
                onLeft={() => navigate({ to: "/settings/managed" })}
              />
            );
          case "announcements":
            return (
              <AnnouncementsPanel
                userId={userId}
                target={{ targetType: "POINT_PACKAGE", targetId: data.id }}
                page={page}
                onPageChange={(next) =>
                  void navigate({
                    search: (previous) => ({ ...previous, page: next === 1 ? undefined : next }),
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
