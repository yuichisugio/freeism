import { Button, buttonVariants, Spinner } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import type {
  CalculationItem,
  PointPackageBody,
  PointPackageDetail,
} from "../../../../shared/contracts/point-package";
import { AUTO_DISTRIBUTION_TARGET_LIMIT } from "../../../../shared/schemas/auto-distribution";
import { isResourceNotFound } from "../../../api/api-client";
import { CopyButton } from "../../../components/copy-button";
import { LoadState } from "../../../components/load-state";
import { useOpenLogin } from "../../../components/login-dialog";
import { NotFoundPage } from "../../../components/not-found-page";
import { PageLayout } from "../../../components/page-layout";
import { PageNavigation } from "../../../components/page-navigation";
import {
  CriterionLink,
  ExternalLink,
  FieldList,
  PackageLink,
  PersonName,
  ProfileSection,
  TargetBadges,
} from "../../../components/target-display";
import { displayTargetName } from "../../../i18n/display-names";
import { formatDateTime, formatShare } from "../../../i18n/format";
import { useLanguage } from "../../../i18n/language";
import { formatMessage, useMessages } from "../../../i18n/messages";
import { apiQueryOptions } from "../../../query/api-query";
import { useEditableByViewer, useRegisteredPackageIds } from "../../../query/viewer-queries";
import { searchPageOf } from "../../../search-params";

export const Route = createFileRoute("/package/$pointPackageId/")({
  validateSearch: (search): { page?: number } => ({ page: searchPageOf(search.page) }),
  component: PointPackagePage,
});

/**
 * パッケージのプロフィールの画面。
 * 基本情報・管理者と更新者・直接の構成（20件ずつ）・最終的に構成する評価軸の割合と、公式パッケージへの追加と管理への導線を表示する。
 * 詳細はCookieを送らない公開の取得で描き、登録済みかと管理者への導線だけを本人の取得から重ねる。
 * 非公開の構成要素は匿名名と割合だけを示し、存在しないパッケージと非公開のパッケージは見つからない画面とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#パッケージのプロフィール画面
 * @see ./package.test.tsx
 */
function PointPackagePage() {
  const messages = useMessages();
  const { pointPackageId } = Route.useParams();
  const { page } = Route.useSearch();
  const navigate = Route.useNavigate();
  const pointPackage = useQuery(
    apiQueryOptions<PointPackageBody>({
      path: `/point-packages/${encodeURIComponent(pointPackageId)}`,
      body: { page: page ?? 1 },
      access: "public",
      keepPreviousPage: true,
    }),
  );
  if (isResourceNotFound(pointPackage.error)) return <NotFoundPage />;
  return (
    <PageLayout title={pointPackage.data?.data.name ?? messages.pointPackage.title}>
      <div className="mt-4">
        <LoadState query={pointPackage}>
          {({ data, meta }) => (
            <>
              <PackageSummary pointPackage={data} />
              <PackageActions pointPackage={data} />
              <ProfileSection title={messages.pointPackage.components}>
                <Components pointPackage={data} />
                <PageNavigation
                  meta={meta}
                  onChange={(nextPage) =>
                    void navigate({
                      search: { page: nextPage === 1 ? undefined : nextPage },
                      resetScroll: false,
                    })
                  }
                />
              </ProfileSection>
              <ProfileSection title={messages.pointPackage.calculation}>
                <p className="text-sm">{messages.pointPackage.calculationDescription}</p>
                <Calculation items={data.calculation} />
              </ProfileSection>
            </>
          )}
        </LoadState>
      </div>
    </PageLayout>
  );
}

/**
 * 基本情報・管理者と更新者。
 */
function PackageSummary({ pointPackage }: Readonly<{ pointPackage: PointPackageDetail }>) {
  const messages = useMessages();
  return (
    <ProfileSection title={messages.pointPackage.basicInfo}>
      <div className="flex flex-wrap items-center gap-2">
        <TargetBadges status={pointPackage.status} />
        <CopyButton value={pointPackage.id} label={messages.copy.packageId} />
        <CopyButton
          value={`${window.location.origin}${window.location.pathname}`}
          label={messages.copy.url}
        />
      </div>
      {pointPackage.status === "INACTIVE" && (
        <p className="text-sm">{messages.pointPackage.inactiveNotice}</p>
      )}
      <FieldList
        fields={[
          [messages.targets.packageId, pointPackage.id],
          [
            messages.targets.description,
            pointPackage.description === null || pointPackage.description === "" ? null : (
              <span key="description" className="whitespace-pre-wrap">
                {pointPackage.description}
              </span>
            ),
          ],
          [
            messages.targets.relatedUrl,
            pointPackage.relatedUrl.length === 0 ? null : (
              <ul key="relatedUrl">
                {pointPackage.relatedUrl.map((url) => (
                  <li key={url}>
                    <ExternalLink href={url} />
                  </li>
                ))}
              </ul>
            ),
          ],
          [
            messages.targets.status,
            pointPackage.status === "ACTIVE" ? messages.targets.active : messages.targets.inactive,
          ],
          [
            messages.targets.admins,
            <ul key="admins">
              {pointPackage.admins.map((admin, index) => (
                // 隠す管理者はIDを持たないため、追加日時の順で区別する。
                // oxlint-disable-next-line react/no-array-index-key
                <li key={index}>
                  <PersonName person={admin} />
                </li>
              ))}
            </ul>,
          ],
          [
            messages.targets.updatedBy,
            <PersonName key="updatedBy" person={pointPackage.updatedBy} />,
          ],
          [messages.targets.createdAt, formatDateTime(pointPackage.createdAt)],
          [messages.targets.updatedAt, formatDateTime(pointPackage.updatedAt)],
          [messages.targets.version, String(pointPackage.version)],
        ]}
      />
    </ProfileSection>
  );
}

/**
 * 公式パッケージへの追加と、管理への導線。
 * 未ログインでは、ログインのモーダルを開き、ログインの後はこの画面へ戻る。
 * 登録済みならその旨を、登録の上限に達していれば理由を表示し、どちらでもなければ本人の設定画面へ移る。
 * 停止中のパッケージも追加できる。
 */
function PackageActions({ pointPackage }: Readonly<{ pointPackage: PointPackageDetail }>) {
  const messages = useMessages();
  const openLogin = useOpenLogin();
  const registeredIds = useRegisteredPackageIds();
  const editable = useEditableByViewer("POINT_PACKAGE", pointPackage.id);
  const addLabel = messages.pointPackage.addToOfficial;
  return (
    <ProfileSection title={messages.pointPackage.actions}>
      <div className="flex flex-wrap items-center gap-2">
        {registeredIds === null ? (
          <Button variant="secondary" onPress={() => openLogin("signIn")}>
            {addLabel}
          </Button>
        ) : registeredIds === undefined ? (
          <Spinner size="sm" aria-label={messages.loadState.loading} />
        ) : registeredIds.includes(pointPackage.id) ? (
          <>
            <Button variant="secondary" isDisabled>
              {addLabel}
            </Button>
            <span className="text-sm">{messages.pointPackage.alreadyRegistered}</span>
          </>
        ) : registeredIds.length >= AUTO_DISTRIBUTION_TARGET_LIMIT ? (
          <>
            <Button variant="secondary" isDisabled>
              {addLabel}
            </Button>
            <span className="text-sm">
              {formatMessage(messages.pointPackage.limitReached, {
                limit: AUTO_DISTRIBUTION_TARGET_LIMIT,
              })}
            </span>
          </>
        ) : (
          <Link
            to="/settings/auto-distribution"
            search={{ add: pointPackage.id }}
            className={buttonVariants({ variant: "secondary" })}
          >
            {addLabel}
          </Link>
        )}
        {editable && (
          <Link
            to="/package/$pointPackageId/manage"
            params={{ pointPackageId: pointPackage.id }}
            className={buttonVariants({ variant: "primary" })}
          >
            {messages.pointPackage.manage}
          </Link>
        )}
      </div>
    </ProfileSection>
  );
}

/**
 * 直接の構成要素の一覧。
 * 公開の要素は種類・名前・ID・リンク・利用状態・割合を、匿名表示の要素は種類・匿名名・割合を表示する。
 * 割合は全構成に対する分数と百分率で表示し、非公開の要素を除いて計算し直さない。
 */
function Components({ pointPackage }: Readonly<{ pointPackage: PointPackageDetail }>) {
  const messages = useMessages();
  const language = useLanguage();
  return (
    <ul className="divide-y divide-separator text-sm">
      {pointPackage.components.map((component) => (
        <li key={component.displayOrder} className="flex flex-wrap items-center gap-2 py-2">
          <span className="text-muted">{messages.pointPackage.componentTypes[component.type]}</span>
          {component.anonymized ? (
            <span>{displayTargetName(component, messages)}</span>
          ) : component.type === "AXIS" && component.evaluationCriterionId !== undefined ? (
            <CriterionLink id={component.evaluationCriterionId} name={component.name} />
          ) : component.pointPackageId !== undefined ? (
            <PackageLink id={component.pointPackageId} name={component.name} />
          ) : (
            <span>{component.name}</span>
          )}
          {component.status !== undefined && <TargetBadges status={component.status} />}
          <span className="ml-auto">
            {formatShare(component.weight, pointPackage.totalWeight, language)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * 最終的に構成する評価軸と割合の一覧。
 * 閲覧できない非公開の評価軸は匿名名と割合で表示し、評価軸IDとリンクを表示しない。
 */
function Calculation({ items }: Readonly<{ items: CalculationItem[] }>) {
  const messages = useMessages();
  const language = useLanguage();
  const totalWeight = items.reduce((sum, item) => sum + item.weight, 0);
  return (
    <ul className="divide-y divide-separator text-sm">
      {items.map((item) => (
        <li key={item.evaluationCriterionId} className="flex flex-wrap items-center gap-2 py-2">
          {item.anonymized ? (
            <span>{displayTargetName(item, messages)}</span>
          ) : (
            <CriterionLink id={item.evaluationCriterionId} name={item.name} />
          )}
          {!item.anonymized && <TargetBadges status={item.status} />}
          <span className="ml-auto">{formatShare(item.weight, totalWeight, language)}</span>
        </li>
      ))}
    </ul>
  );
}
