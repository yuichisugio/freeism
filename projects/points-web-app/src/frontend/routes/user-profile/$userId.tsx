import { buttonVariants, Card, Tabs } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import type { SuccessBody } from "../../../shared/contracts/success-body";
import type { UserProfile } from "../../../shared/contracts/user-profile";
import { formatAmountForDisplay } from "../../../shared/utils/amount-display";
import { isResourceNotFound } from "../../api/api-client";
import { useSessionUser } from "../../auth/session-user";
import { Amount } from "../../components/amount";
import { DataTable } from "../../components/data-table";
import { ExternalAccountList } from "../../components/external-accounts";
import { LoadState } from "../../components/load-state";
import {
  PointHistoryPanel,
  type PointHistorySearch,
  pointHistorySearchOf,
} from "../../components/point-history";
import { NotFoundPage } from "../../components/not-found-page";
import { PageLayout } from "../../components/page-layout";
import {
  AnonymousTarget,
  BasicInfoSection,
  ProfileColumns,
  ProfileDescription,
} from "../../components/public-profile";
import { EmptyNotice, Row, RowList } from "../../components/row-list";
import {
  CriterionLink,
  ExternalLink,
  FieldList,
  HiddenNotice,
  PackageLink,
  ProfileSection,
  TargetBadges,
} from "../../components/target-display";
import { TargetMark } from "../../components/target-mark";
import { displayTargetName, displayUserName } from "../../i18n/display-names";
import { formatDateTime, formatShare } from "../../i18n/format";
import { useLanguage } from "../../i18n/language";
import { formatMessage, type Messages, useMessages } from "../../i18n/messages";
import { apiQueryOptions } from "../../query/api-query";
import { searchChoiceOf } from "../../search-params";

/**
 * 利用者のプロフィールの画面のクエリ。
 * `tab=history`で履歴のタブを開き、履歴の種類・評価軸・ページ・初回履歴IDの絞り込みを持つ。
 */
interface UserProfileSearch extends PointHistorySearch {
  tab?: "history";
}

export const Route = createFileRoute("/user-profile/$userId")({
  validateSearch: (search): UserProfileSearch => ({
    tab: searchChoiceOf(search.tab, ["history"]),
    ...pointHistorySearchOf(search),
  }),
  component: UserProfilePage,
});

/**
 * 利用者の公開プロフィールの取得。
 * ログイン中もCookieを送らず、本人が開いた場合も他人と同じ公開範囲を表示する。
 */
function userProfileQueryOptions(userId: string) {
  return apiQueryOptions<SuccessBody<UserProfile>>({
    path: `/users/${encodeURIComponent(userId)}`,
    access: "public",
  });
}

/**
 * 利用者の公開プロフィールの画面。
 * 基本情報・ポイント一覧・公式パッケージ・連携情報の区画と、履歴のタブを表示する。
 * 公開していない区画も見出しを表示し、「この情報は非表示です」と案内する。
 * 存在しない・退会済み・非公開の利用者は、見つからない画面とする。
 * 本人が開いた場合は、見出しに編集の画面への導線を加える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開する情報と画面の構成
 * @see ./user-profile.test.tsx
 */
function UserProfilePage() {
  const messages = useMessages();
  const { userId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const user = useSessionUser();
  const profile = useQuery(userProfileQueryOptions(userId));
  if (isResourceNotFound(profile.error)) return <NotFoundPage />;
  const basicInfo = profile.data?.data.basicInfo;
  const shownInfo = basicInfo !== undefined && "name" in basicInfo ? basicInfo : undefined;
  const name = shownInfo && displayUserName(shownInfo.name, messages);
  return (
    <PageLayout
      title={name ?? messages.userProfile.title}
      mark={name && <TargetMark type="user" id={userId} name={name} size="lg" />}
      subtitle={
        shownInfo?.description && <ProfileDescription>{shownInfo.description}</ProfileDescription>
      }
      actions={
        user?.id === userId && (
          <Link to="/settings" className={buttonVariants({ variant: "outline" })}>
            {messages.userProfile.edit}
          </Link>
        )
      }
    >
      <LoadState query={profile}>
        {({ data }) => (
          <Tabs
            variant="secondary"
            selectedKey={search.tab ?? "profile"}
            onSelectionChange={(key) =>
              void navigate({ search: key === "history" ? { tab: "history" } : {} })
            }
          >
            <Tabs.ListContainer>
              <Tabs.List aria-label={messages.userProfile.tabs}>
                <Tabs.Tab id="profile">
                  {messages.userProfile.profileTab}
                  <Tabs.Indicator />
                </Tabs.Tab>
                <Tabs.Tab id="history">
                  {messages.userProfile.historyTab}
                  <Tabs.Indicator />
                </Tabs.Tab>
              </Tabs.List>
            </Tabs.ListContainer>
            <Tabs.Panel id="profile">
              <ProfileSections profile={data} />
            </Tabs.Panel>
            <Tabs.Panel id="history">
              {data.history.isPublic ? (
                <PointHistoryPanel
                  userId={data.id}
                  access="public"
                  criteria={"items" in data.points ? data.points.items : []}
                  search={search}
                  onSearchChange={(change) =>
                    void navigate({
                      search: (previous) => ({ ...previous, ...change }),
                      resetScroll: false,
                    })
                  }
                />
              ) : (
                <HiddenNotice />
              )}
            </Tabs.Panel>
          </Tabs>
        )}
      </LoadState>
    </PageLayout>
  );
}

/**
 * プロフィールのタブの区画。
 * 自動分配の設定は、公式パッケージを公開しているときだけ区画を分けて示す。
 */
function ProfileSections({ profile }: Readonly<{ profile: UserProfile }>) {
  const messages = useMessages();
  const { basicInfo, points, pointPackages, connections } = profile;
  return (
    <ProfileColumns
      aside={
        <>
          {"name" in basicInfo ? (
            <BasicInfoSection
              title={messages.userProfile.basicInfo}
              id={profile.id}
              copyIdLabel={messages.copy.userId}
              fields={[[messages.targets.userId, profile.id]]}
            />
          ) : (
            <ProfileSection title={messages.userProfile.basicInfo}>
              <HiddenNotice />
            </ProfileSection>
          )}
          <ProfileSection title={messages.userProfile.pointPackages}>
            {"items" in pointPackages ? (
              <PointPackageItems items={pointPackages.items} />
            ) : (
              <HiddenNotice />
            )}
          </ProfileSection>
          {"items" in pointPackages && <AutoDistribution section={pointPackages} />}
        </>
      }
    >
      <ProfileSection title={messages.userProfile.points}>
        {"items" in points ? <PointItems items={points.items} /> : <HiddenNotice />}
      </ProfileSection>
      <ProfileSection title={messages.userProfile.connections}>
        {"items" in connections ? <ConnectionItems items={connections.items} /> : <HiddenNotice />}
      </ProfileSection>
    </ProfileColumns>
  );
}

// --------------------------------------------------

/**
 * 公開した区画の内容の型。
 */
type ShownSection<TSection> = Extract<TSection, { items: unknown }>;

/**
 * ポイント一覧。
 * 評価軸の名前・ID・停止状態と、公開した残高・累計評価額を表示する。
 */
function PointItems({ items }: Readonly<{ items: ShownSection<UserProfile["points"]>["items"] }>) {
  const messages = useMessages();
  if (items.length === 0) return <EmptyNotice>{messages.userProfile.pointsEmpty}</EmptyNotice>;
  return (
    <DataTable
      label={messages.userProfile.points}
      columns={[
        { label: messages.history.criterion },
        { label: messages.userProfile.balance, isNumber: true },
        { label: messages.userProfile.evaluationTotal, isNumber: true },
      ]}
      rows={items.map((item) => ({
        key: item.evaluationCriterionId,
        cells: [
          <div key="criterion" className="flex flex-wrap items-center gap-2">
            <CriterionLink id={item.evaluationCriterionId} name={item.name} />
            <TargetBadges status={item.status} />
          </div>,
          <strong key="balance">
            <PublicAmount value={item.balance} />
          </strong>,
          <PublicAmount key="evaluationTotal" value={item.evaluationTotal} />,
        ],
      }))}
    />
  );
}

/**
 * 公開した金額。
 * 公開していない金額は、その旨を示す。
 */
function PublicAmount({ value }: Readonly<{ value: string | undefined }>) {
  const messages = useMessages();
  return value === undefined ? (
    <span className="font-normal whitespace-nowrap text-muted">{messages.targets.private}</span>
  ) : (
    <Amount value={value} />
  );
}

/**
 * 公式パッケージの一覧。
 * 見る人が閲覧できない非公開パッケージは、匿名名と配分割合だけを示し、リンクとIDを出さない。
 */
function PointPackageItems({
  items,
}: Readonly<{ items: ShownSection<UserProfile["pointPackages"]>["items"] }>) {
  const messages = useMessages();
  const language = useLanguage();
  const totalWeight = items.reduce((sum, item) => sum + item.weight, 0);
  if (items.length === 0) {
    return <EmptyNotice>{messages.userProfile.pointPackagesEmpty}</EmptyNotice>;
  }
  return (
    <RowList>
      {items.map((item, index) => (
        // 匿名のパッケージはIDを持たないため、設定した表示順で区別する。
        // oxlint-disable-next-line react/no-array-index-key
        <Row key={index} end={formatShare(item.weight, totalWeight, language)}>
          {item.anonymized || item.pointPackageId === null ? (
            <AnonymousTarget type="package" name={displayTargetName(item, messages)} />
          ) : (
            <PackageLink id={item.pointPackageId} name={item.name} />
          )}
        </Row>
      ))}
    </RowList>
  );
}

/**
 * 自動分配の設定。
 */
function AutoDistribution({
  section,
}: Readonly<{ section: ShownSection<UserProfile["pointPackages"]> }>) {
  const messages = useMessages();
  return (
    <ProfileSection title={messages.userProfile.autoDistribution}>
      <Card>
        <FieldList
          fields={[
            [messages.userProfile.autoDistributionState, autoDistributionText(section, messages)],
            [
              messages.userProfile.effectiveAt,
              section.effectiveAt === null ? null : formatDateTime(section.effectiveAt),
            ],
          ]}
        />
      </Card>
    </ProfileSection>
  );
}

/**
 * 自動分配の設定を、有効・無効と分配する割合または固定額の文にする。
 */
function autoDistributionText(
  {
    autoDistributionEnabled,
    distributionBasis,
    distributionValue,
  }: ShownSection<UserProfile["pointPackages"]>,
  messages: Messages,
): string {
  if (autoDistributionEnabled === null) return messages.userProfile.autoDistributionUnset;
  const state = autoDistributionEnabled
    ? messages.userProfile.enabled
    : messages.userProfile.disabled;
  if (distributionBasis === null || distributionValue === null) return state;
  return formatMessage(
    distributionBasis === "PERCENT"
      ? messages.userProfile.distributionPercent
      : messages.userProfile.distributionFixedAmount,
    { state, value: formatAmountForDisplay(distributionValue) },
  );
}

/**
 * 連携情報の一覧。
 * 連携先AccountsのプロフィールURL・ユーザーIDと、Accountsが提供した外部アカウントを表示する。
 */
function ConnectionItems({
  items,
}: Readonly<{ items: ShownSection<UserProfile["connections"]>["items"] }>) {
  const messages = useMessages();
  if (items.length === 0) return <EmptyNotice>{messages.userProfile.connectionsEmpty}</EmptyNotice>;
  return items.map((item) => (
    <RowList key={`${item.accountsOrigin} ${item.accountsUserId}`} label={item.accountsServiceName}>
      <Row
        end={
          <ExternalLink href={item.accountsProfileUrl}>
            {messages.userProfile.accountsProfile}
          </ExternalLink>
        }
      >
        <span className="font-semibold">{item.accountsServiceName}</span>
        <span className="text-xs wrap-anywhere text-muted">
          {formatMessage(messages.targets.id, { id: item.accountsUserId })}
        </span>
      </Row>
      {item.externalAccounts !== null && item.externalAccounts.length > 0 && (
        <li>
          <ExternalAccountList accounts={item.externalAccounts} />
        </li>
      )}
    </RowList>
  ));
}
