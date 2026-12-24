import { Button, buttonVariants, Chip, Spinner } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import type {
  CalculationItem,
  PointPackageBody,
  PointPackageDetail,
} from "../../../../shared/contracts/point-package";
import { AUTO_DISTRIBUTION_TARGET_LIMIT } from "../../../../shared/schemas/auto-distribution";
import { isResourceNotFound } from "../../../api/api-client";
import { LoadState } from "../../../components/load-state";
import { useOpenLogin } from "../../../components/login-dialog";
import { NotFoundPage } from "../../../components/not-found-page";
import { PageLayout } from "../../../components/page-layout";
import { PageNavigation } from "../../../components/page-navigation";
import {
  AdminsSection,
  AnonymousTarget,
  BasicInfoSection,
  ProfileColumns,
  ProfileDescription,
  ProfileNotices,
  RelatedUrls,
} from "../../../components/public-profile";
import { Row, RowList } from "../../../components/row-list";
import { ShareBar } from "../../../components/share-bar";
import {
  CriterionLink,
  PackageLink,
  PersonName,
  ProfileSection,
  TargetBadges,
} from "../../../components/target-display";
import { TargetMark } from "../../../components/target-mark";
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
  const detail = pointPackage.data?.data;
  return (
    <PageLayout
      title={detail?.name ?? messages.pointPackage.title}
      mark={detail && <TargetMark type="package" id={detail.id} name={detail.name} size="lg" />}
      badges={detail && <TargetBadges status={detail.status} />}
      subtitle={
        detail?.description && <ProfileDescription>{detail.description}</ProfileDescription>
      }
      actions={detail && <PackageActions pointPackage={detail} />}
    >
      <LoadState query={pointPackage}>
        {({ data, meta }) => (
          <>
            <ProfileNotices
              notices={data.status === "INACTIVE" ? [messages.pointPackage.inactiveNotice] : []}
            />
            <ProfileColumns
              aside={
                <>
                  <PackageBasicInfo pointPackage={data} />
                  <AdminsSection admins={data.admins} />
                </>
              }
            >
              <ProfileSection title={messages.pointPackage.calculation}>
                <Calculation items={data.calculation} />
              </ProfileSection>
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
            </ProfileColumns>
          </>
        )}
      </LoadState>
    </PageLayout>
  );
}

/**
 * 基本情報。
 */
function PackageBasicInfo({ pointPackage }: Readonly<{ pointPackage: PointPackageDetail }>) {
  const messages = useMessages();
  return (
    <BasicInfoSection
      title={messages.pointPackage.basicInfo}
      id={pointPackage.id}
      copyIdLabel={messages.copy.packageId}
      fields={[
        [messages.targets.packageId, pointPackage.id],
        [
          messages.targets.status,
          pointPackage.status === "ACTIVE" ? messages.targets.active : messages.targets.inactive,
        ],
        [
          messages.targets.relatedUrl,
          pointPackage.relatedUrl.length === 0 ? null : (
            <RelatedUrls key="relatedUrl" urls={pointPackage.relatedUrl} />
          ),
        ],
        [messages.targets.createdAt, formatDateTime(pointPackage.createdAt)],
        [messages.targets.updatedAt, formatDateTime(pointPackage.updatedAt)],
        [messages.targets.version, String(pointPackage.version)],
        [
          messages.targets.updatedBy,
          <PersonName key="updatedBy" person={pointPackage.updatedBy} />,
        ],
      ]}
    />
  );
}

/**
 * 見出しに置く、公式パッケージへの追加と、管理への導線。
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
    <div className="flex flex-wrap items-center gap-2">
      {editable && (
        <Link
          to="/package/$pointPackageId/manage"
          params={{ pointPackageId: pointPackage.id }}
          className={buttonVariants({ variant: "outline" })}
        >
          {messages.pointPackage.manage}
        </Link>
      )}
      {registeredIds === null ? (
        <Button onPress={() => openLogin("signIn")}>{addLabel}</Button>
      ) : registeredIds === undefined ? (
        <Spinner size="sm" aria-label={messages.loadState.loading} />
      ) : registeredIds.includes(pointPackage.id) ? (
        <Chip>{messages.pointPackage.alreadyRegistered}</Chip>
      ) : registeredIds.length >= AUTO_DISTRIBUTION_TARGET_LIMIT ? (
        <>
          <Button isDisabled>{addLabel}</Button>
          <span className="text-[13px] text-muted">
            {formatMessage(messages.pointPackage.limitReached, {
              limit: AUTO_DISTRIBUTION_TARGET_LIMIT,
            })}
          </span>
        </>
      ) : (
        <Link
          to="/settings/auto-distribution"
          search={{ add: pointPackage.id }}
          className={buttonVariants()}
        >
          {addLabel}
        </Link>
      )}
    </div>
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
    <RowList>
      {pointPackage.components.map((component) => (
        <Row
          key={component.displayOrder}
          end={formatShare(component.weight, pointPackage.totalWeight, language)}
        >
          {component.evaluationCriterionId !== undefined ? (
            <CriterionLink id={component.evaluationCriterionId} name={component.name} />
          ) : component.pointPackageId !== undefined ? (
            <PackageLink id={component.pointPackageId} name={component.name} />
          ) : (
            <AnonymousTarget
              type={component.type === "AXIS" ? "criterion" : "package"}
              name={displayTargetName(component, messages)}
            />
          )}
          <span className="text-[13px] text-muted">
            {messages.pointPackage.componentTypes[component.type]}
          </span>
          {component.status !== undefined && <TargetBadges status={component.status} />}
        </Row>
      ))}
    </RowList>
  );
}

/**
 * 最終的に構成する評価軸と割合の、帯と一覧。
 * 閲覧できない非公開の評価軸は匿名名と割合で表示し、評価軸IDとリンクを表示しない。
 * 帯の色も、評価軸IDではなく匿名名から決める。
 */
function Calculation({ items }: Readonly<{ items: CalculationItem[] }>) {
  const messages = useMessages();
  const language = useLanguage();
  const totalWeight = items.reduce((sum, item) => sum + item.weight, 0);
  return (
    <RowList>
      <li aria-hidden="true" className="px-4 py-4.5">
        <ShareBar
          items={items.map((item) => ({
            id: item.anonymized ? displayTargetName(item, messages) : item.evaluationCriterionId,
            weight: item.weight,
          }))}
        />
      </li>
      {items.map((item) => (
        <Row key={item.evaluationCriterionId} end={formatShare(item.weight, totalWeight, language)}>
          {item.anonymized ? (
            <AnonymousTarget type="criterion" name={displayTargetName(item, messages)} />
          ) : (
            <>
              <CriterionLink id={item.evaluationCriterionId} name={item.name} />
              <TargetBadges status={item.status} />
            </>
          )}
        </Row>
      ))}
    </RowList>
  );
}
