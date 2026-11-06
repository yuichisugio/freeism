import { Chip, Tabs } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import type { SuccessBody } from "../../../shared/contracts/success-body";
import type { UserProfile } from "../../../shared/contracts/user-profile";
import { formatAmountForDisplay } from "../../../shared/utils/amount-display";
import { isResourceNotFound } from "../../api/api-client";
import { CopyButton } from "../../components/copy-button";
import { LoadState } from "../../components/load-state";
import {
  PointHistoryPanel,
  type PointHistorySearch,
  pointHistorySearchOf,
} from "../../components/point-history";
import { NotFoundPage } from "../../components/not-found-page";
import { PageLayout } from "../../components/page-layout";
import {
  CriterionLink,
  ExternalLink,
  FieldList,
  HiddenNotice,
  PackageLink,
  ProfileSection,
  TargetBadges,
} from "../../components/target-display";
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
 * 基本情報・ポイント一覧・公式パッケージ・連携情報の4区画と、履歴のタブを表示する。
 * 公開していない区画も見出しを表示し、「この情報は非表示です」と案内する。
 * 存在しない・退会済み・非公開の利用者は、見つからない画面とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開する情報と画面の構成
 * @see ./user-profile.test.tsx
 */
function UserProfilePage() {
  const messages = useMessages();
  const { userId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const profile = useQuery(userProfileQueryOptions(userId));
  if (isResourceNotFound(profile.error)) return <NotFoundPage />;
  const basicInfo = profile.data?.data.basicInfo;
  const title =
    basicInfo !== undefined && "name" in basicInfo
      ? displayUserName(basicInfo.name, messages)
      : messages.userProfile.title;
  return (
    <PageLayout title={title}>
      <div className="mt-4">
        <LoadState query={profile}>
          {({ data }) => (
            <Tabs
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
      </div>
    </PageLayout>
  );
}

/**
 * プロフィールのタブの4区画。
 */
function ProfileSections({ profile }: Readonly<{ profile: UserProfile }>) {
  const messages = useMessages();
  const { basicInfo, points, pointPackages, connections } = profile;
  return (
    <>
      <ProfileSection title={messages.userProfile.basicInfo}>
        {"name" in basicInfo ? (
          <>
            <FieldList
              fields={[
                [messages.userProfile.displayName, displayUserName(basicInfo.name, messages)],
                [messages.targets.userId, profile.id],
                [
                  messages.targets.description,
                  basicInfo.description === "" ? null : (
                    <span key="description" className="whitespace-pre-wrap">
                      {basicInfo.description}
                    </span>
                  ),
                ],
              ]}
            />
            <div className="flex flex-wrap gap-2">
              <CopyButton value={profile.id} label={messages.copy.userId} />
              <CopyButton
                value={`${window.location.origin}${window.location.pathname}`}
                label={messages.copy.url}
              />
            </div>
          </>
        ) : (
          <HiddenNotice />
        )}
      </ProfileSection>
      <ProfileSection title={messages.userProfile.points}>
        {"items" in points ? <PointItems items={points.items} /> : <HiddenNotice />}
      </ProfileSection>
      <ProfileSection title={messages.userProfile.pointPackages}>
        {"items" in pointPackages ? (
          <PointPackageItems section={pointPackages} />
        ) : (
          <HiddenNotice />
        )}
      </ProfileSection>
      <ProfileSection title={messages.userProfile.connections}>
        {"items" in connections ? <ConnectionItems items={connections.items} /> : <HiddenNotice />}
      </ProfileSection>
    </>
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
  if (items.length === 0) return <p className="text-sm">{messages.userProfile.pointsEmpty}</p>;
  return (
    <ul className="divide-y divide-separator">
      {items.map((item) => (
        <li key={item.evaluationCriterionId} className="flex flex-col gap-1 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <CriterionLink id={item.evaluationCriterionId} name={item.name} />
            <TargetBadges status={item.status} />
          </div>
          <FieldList
            fields={[
              [
                messages.userProfile.balance,
                item.balance === undefined ? null : formatAmountForDisplay(item.balance),
              ],
              [
                messages.userProfile.evaluationTotal,
                item.evaluationTotal === undefined
                  ? null
                  : formatAmountForDisplay(item.evaluationTotal),
              ],
            ]}
          />
        </li>
      ))}
    </ul>
  );
}

/**
 * 公式パッケージの一覧と自動分配の設定。
 * 見る人が閲覧できない非公開パッケージは、匿名名と配分割合だけを示し、リンクとIDを出さない。
 */
function PointPackageItems({
  section,
}: Readonly<{ section: ShownSection<UserProfile["pointPackages"]> }>) {
  const messages = useMessages();
  const language = useLanguage();
  const totalWeight = section.items.reduce((sum, item) => sum + item.weight, 0);
  return (
    <>
      <FieldList
        fields={[
          [messages.userProfile.autoDistribution, autoDistributionText(section, messages)],
          [
            messages.userProfile.effectiveAt,
            section.effectiveAt === null ? null : formatDateTime(section.effectiveAt),
          ],
        ]}
      />
      {section.items.length === 0 ? (
        <p className="text-sm">{messages.userProfile.pointPackagesEmpty}</p>
      ) : (
        <ul className="divide-y divide-separator">
          {section.items.map((item, index) => (
            // 匿名のパッケージはIDを持たないため、設定した表示順で区別する。
            // oxlint-disable-next-line react/no-array-index-key
            <li key={index} className="flex flex-wrap items-center gap-2 py-2">
              {item.anonymized || item.pointPackageId === null ? (
                <span>{displayTargetName(item, messages)}</span>
              ) : (
                <PackageLink id={item.pointPackageId} name={item.name} />
              )}
              <span className="ml-auto text-sm">
                {formatShare(item.weight, totalWeight, language)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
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
  if (items.length === 0) return <p className="text-sm">{messages.userProfile.connectionsEmpty}</p>;
  return (
    <ul className="divide-y divide-separator">
      {items.map((item) => (
        <li
          key={`${item.accountsOrigin} ${item.accountsUserId}`}
          className="flex flex-col gap-2 py-2"
        >
          <FieldList
            fields={[
              [messages.userProfile.accountsService, item.accountsServiceName],
              [messages.targets.userId, item.accountsUserId],
              [
                messages.userProfile.accountsProfile,
                <ExternalLink key="profile" href={item.accountsProfileUrl} />,
              ],
            ]}
          />
          {item.externalAccounts !== null && item.externalAccounts.length > 0 && (
            <ul className="flex flex-col gap-2 pl-4">
              {item.externalAccounts.map((account, index) => (
                // 外部アカウントは一覧の中のIDを持たないため、提供された順で区別する。
                // oxlint-disable-next-line react/no-array-index-key
                <li key={index} className="flex flex-col gap-1 border-l border-separator pl-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold">
                      {account.service ?? messages.userProfile.unknownService}
                    </span>
                    {account.displayName !== null && <span>{account.displayName}</span>}
                    <Chip
                      size="sm"
                      color={account.verificationStatus === "verified" ? "success" : "default"}
                    >
                      {messages.userProfile.verificationStatus[account.verificationStatus]}
                    </Chip>
                  </div>
                  <ul className="text-sm">
                    {account.identifiers.map((identifier) => (
                      <li key={JSON.stringify(identifier)}>
                        {identifier.type === "url" ? (
                          <ExternalLink href={identifier.url} />
                        ) : identifier.type === "provider_account" ? (
                          `${identifier.provider}: ${identifier.accountId}`
                        ) : (
                          `${identifier.provider}: @${identifier.username}`
                        )}
                      </li>
                    ))}
                    {account.verifications.map((verification) => (
                      <li key={verification.method}>
                        {formatMessage(messages.userProfile.verification, {
                          method: messages.userProfile.verificationMethods[verification.method],
                          verifiedAt:
                            verification.verifiedAt === null
                              ? "-"
                              : formatDateTime(verification.verifiedAt),
                        })}
                      </li>
                    ))}
                    {account.linkedAt !== null && (
                      <li>
                        {formatMessage(messages.userProfile.linkedAt, {
                          linkedAt: formatDateTime(account.linkedAt),
                        })}
                      </li>
                    )}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
