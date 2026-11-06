import { buttonVariants, Chip } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import type { SearchResultItem } from "../../../shared/contracts/search";
import { isAppAdmin } from "../../auth/session-user";
import { CompletionNotice } from "../../components/confirmation-panel";
import { LoadState } from "../../components/load-state";
import { PageNavigation } from "../../components/page-navigation";
import { SettingsLayout } from "../../components/settings-layout";
import { ProfileSection, TargetBadges } from "../../components/target-display";
import { useMessages } from "../../i18n/messages";
import {
  editableTargetsQueryOptions,
  oauthClientsQueryOptions,
} from "../../query/management-queries";
import { searchChoiceOf, searchPageOf } from "../../search-params";

/**
 * 管理対象の種類。
 * 評価軸とパッケージとする。
 */
const MANAGED_TYPES = ["EVALUATION_CRITERION", "POINT_PACKAGE"] as const;

/**
 * 管理対象の種類の型。
 */
type ManagedType = (typeof MANAGED_TYPES)[number];

/**
 * 種類ごとの、ページを書くクエリの名前。
 */
const PAGE_PARAMS = {
  EVALUATION_CRITERION: "criteriaPage",
  POINT_PACKAGE: "packagesPage",
} as const satisfies Record<ManagedType, string>;

/**
 * 管理対象の一覧の画面のクエリ。
 * 種類ごとのページと、管理画面で完全に削除した後に受け取る、削除した対象の種類とする。
 * `clientsPage`は、OAuthクライアントのページとする。
 */
interface ManagedSearch {
  criteriaPage?: number;
  packagesPage?: number;
  clientsPage?: number;
  deleted?: ManagedType;
}

export const Route = createFileRoute("/settings/managed")({
  validateSearch: (search): ManagedSearch => ({
    criteriaPage: searchPageOf(search.criteriaPage),
    packagesPage: searchPageOf(search.packagesPage),
    clientsPage: searchPageOf(search.clientsPage),
    deleted: searchChoiceOf(search.deleted, MANAGED_TYPES),
  }),
  component: ManagedPage,
});

/**
 * 管理対象の一覧の画面。
 * 本人が管理できる評価軸とパッケージを種類ごとに作成の新しい順で表示し、管理画面・プロフィール・作成画面への導線を置く。
 * 管理しているOAuthクライアントも表示し、開発者向けの画面への導線を置く。
 * 全体管理者には、全ての評価軸・パッケージ・OAuthクライアントと、全体のお知らせ・接続先Accountsの管理への導線を表示する。
 * 非公開の対象のプロフィールは管理者にも見つからない画面のため、公開の対象だけにプロフィールの導線を置く。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 * @see ./managed.test.tsx
 */
function ManagedPage() {
  const messages = useMessages();
  const { deleted } = Route.useSearch();
  return (
    <SettingsLayout title={messages.pageTitles.managed}>
      {(user) => (
        <>
          {deleted !== undefined && <CompletionNotice title={messages.managed.deleted[deleted]} />}
          {MANAGED_TYPES.map((type) => (
            <ManagedTargets key={type} type={type} />
          ))}
          <ManagedOAuthClients />
          {isAppAdmin(user) && <AppAdministration />}
        </>
      )}
    </SettingsLayout>
  );
}

/**
 * 1つの種類の管理対象の一覧と、作成画面への導線。
 */
function ManagedTargets({ type }: Readonly<{ type: ManagedType }>) {
  const messages = useMessages();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const pageParam = PAGE_PARAMS[type];
  const targets = useQuery(editableTargetsQueryOptions(type, search[pageParam] ?? 1));
  const labels = messages.managed.types[type];
  return (
    <ProfileSection title={labels.title}>
      <div>
        <Link
          to={type === "EVALUATION_CRITERION" ? "/criteria/new" : "/package/new"}
          className={buttonVariants({ variant: "secondary" })}
        >
          {labels.create}
        </Link>
      </div>
      <LoadState
        query={targets}
        isEmpty={({ data }) => data.length === 0}
        empty={<p className="text-sm">{labels.empty}</p>}
      >
        {({ data, meta }) => (
          <>
            <ul className="divide-y divide-separator text-sm">
              {data.map((item) => (
                <ManagedTargetItem key={item.id} item={item} />
              ))}
            </ul>
            <PageNavigation
              meta={meta}
              onChange={(page) =>
                void navigate({
                  search: (previous) => ({
                    ...previous,
                    deleted: undefined,
                    [pageParam]: page === 1 ? undefined : page,
                  }),
                  resetScroll: false,
                })
              }
            />
          </>
        )}
      </LoadState>
    </ProfileSection>
  );
}

/**
 * 管理対象の1件。
 * 名前・ID・公開と利用の状態と、管理画面・プロフィールへのリンクを表示する。
 */
function ManagedTargetItem({ item }: Readonly<{ item: SearchResultItem }>) {
  const messages = useMessages();
  const isCriterion = item.type === "EVALUATION_CRITERION";
  return (
    <li className="flex flex-wrap items-center gap-2 py-2">
      <span className="font-bold">{item.name}</span>
      <span className="text-xs text-muted">{item.id}</span>
      <TargetBadges isPublic={item.isPublic} status={item.status} />
      <span className="ml-auto flex flex-wrap gap-3">
        {isCriterion ? (
          <Link
            to="/criteria/$evaluationCriterionId/manage"
            params={{ evaluationCriterionId: item.id }}
            className="underline"
          >
            {messages.criterion.manage}
          </Link>
        ) : (
          <Link
            to="/package/$pointPackageId/manage"
            params={{ pointPackageId: item.id }}
            className="underline"
          >
            {messages.criterion.manage}
          </Link>
        )}
        {item.isPublic &&
          (isCriterion ? (
            <Link
              to="/criteria/$evaluationCriterionId"
              params={{ evaluationCriterionId: item.id }}
              className="underline"
            >
              {messages.managed.profile}
            </Link>
          ) : (
            <Link
              to="/package/$pointPackageId"
              params={{ pointPackageId: item.id }}
              className="underline"
            >
              {messages.managed.profile}
            </Link>
          ))}
      </span>
    </li>
  );
}

/**
 * 管理しているOAuthクライアントの一覧。
 * 名前・Client IDと、一時停止中ならその状態を表示し、登録と管理は開発者向けの画面へ案内する。
 * 開発者向けの画面は同じ順と件数で一覧を表示するため、同じページへ移る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
function ManagedOAuthClients() {
  const messages = useMessages();
  const { clientsPage = 1 } = Route.useSearch();
  const navigate = Route.useNavigate();
  const clients = useQuery(oauthClientsQueryOptions(clientsPage));
  return (
    <ProfileSection title={messages.managed.oauthClients.title}>
      <LoadState
        query={clients}
        isEmpty={({ data }) => data.length === 0}
        empty={<p className="text-sm">{messages.managed.oauthClients.empty}</p>}
      >
        {({ data, meta }) => (
          <>
            <ul className="divide-y divide-separator text-sm">
              {data.map((client) => (
                <li key={client.clientId} className="flex flex-wrap items-center gap-2 py-2">
                  <span className="font-bold">{client.name}</span>
                  <span className="text-xs text-muted">{client.clientId}</span>
                  {client.status === "INACTIVE" && (
                    <Chip size="sm" color="warning">
                      {messages.developer.statuses.INACTIVE}
                    </Chip>
                  )}
                  <Link
                    to="/settings/developer"
                    search={{ page: clientsPage === 1 ? undefined : clientsPage }}
                    className="ml-auto underline"
                  >
                    {messages.managed.oauthClients.manage}
                  </Link>
                </li>
              ))}
            </ul>
            <PageNavigation
              meta={meta}
              onChange={(page) =>
                void navigate({
                  search: (previous) => ({
                    ...previous,
                    deleted: undefined,
                    clientsPage: page === 1 ? undefined : page,
                  }),
                  resetScroll: false,
                })
              }
            />
          </>
        )}
      </LoadState>
    </ProfileSection>
  );
}

/**
 * 全体管理者の、アプリ全体の管理への導線。
 * 全体のお知らせと、接続先Accountsの管理の画面へ移る。
 */
function AppAdministration() {
  const messages = useMessages();
  return (
    <ProfileSection title={messages.managed.appAdmin.title}>
      <ul className="flex flex-col gap-2">
        <li>
          <Link to="/admin/announcements" className="underline">
            {messages.managed.appAdmin.announcements}
          </Link>
        </li>
        <li>
          <Link to="/admin/accounts-connections" className="underline">
            {messages.managed.appAdmin.accountsConnections}
          </Link>
        </li>
      </ul>
    </ProfileSection>
  );
}
