import { Button, buttonVariants, FieldError, Input, Spinner, TextField } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";

import type {
  EvaluationCriterionDetail,
  MonthlyEvaluationSetting,
} from "../../../../shared/contracts/evaluation-criterion";
import { formatAmountForDisplay } from "../../../../shared/utils/amount-display";
import { isResourceNotFound } from "../../../api/api-client";
import { useSessionUser } from "../../../auth/session-user";
import {
  ExchangeRateList,
  exchangeRatesQueryOptions,
} from "../../../components/exchange-rate-list";
import { LoadState } from "../../../components/load-state";
import { useOpenLogin } from "../../../components/login-dialog";
import { NotFoundPage } from "../../../components/not-found-page";
import { PageLayout } from "../../../components/page-layout";
import { PageNavigation } from "../../../components/page-navigation";
import {
  AdminsSection,
  BasicInfoSection,
  ProfileColumns,
  ProfileDescription,
  ProfileNotices,
  RelatedUrls,
} from "../../../components/public-profile";
import { EmptyNotice, Row, RowList } from "../../../components/row-list";
import {
  CriterionLink,
  FieldList,
  PersonName,
  ProfileSection,
  TargetBadges,
} from "../../../components/target-display";
import { TargetMark } from "../../../components/target-mark";
import { formatDateTime } from "../../../i18n/format";
import { formatMessage, type Messages, useMessages } from "../../../i18n/messages";
import { evaluationCriterionQueryOptions } from "../../../query/public-queries";
import { useEditableByViewer } from "../../../query/viewer-queries";
import { searchPageOf, searchTextOf } from "../../../search-params";

/**
 * 評価軸のプロフィールに並べる、交換倍率の件数。
 */
const EXCHANGE_RATE_COUNT = 5;

/**
 * 評価対象月の形（UTCの年月`YYYY-MM`）。
 */
const EVALUATION_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export const Route = createFileRoute("/criteria/$evaluationCriterionId/")({
  validateSearch: (search): { month?: string; page?: number } => {
    const month = searchTextOf(search.month);
    return {
      month: month !== undefined && EVALUATION_MONTH_PATTERN.test(month) ? month : undefined,
      page: searchPageOf(search.page),
    };
  },
  component: EvaluationCriterionPage,
});

/**
 * 評価軸のプロフィールの画面。
 * 公開できる設定事項・交換倍率・月別評価方式・管理者と更新者を表示し、見出しに利用と管理の操作への導線を置く。
 * 詳細はCookieを送らない公開の取得で描き、管理者への導線だけを本人の編集可否の取得から重ねる。
 * 存在しない軸と非公開の軸は、管理者にも見つからない画面とする。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸のプロフィール画面
 * @see ./criterion.test.tsx
 */
function EvaluationCriterionPage() {
  const messages = useMessages();
  const { evaluationCriterionId } = Route.useParams();
  const { month, page } = Route.useSearch();
  const criterion = useQuery(
    evaluationCriterionQueryOptions(evaluationCriterionId, { page, month }),
  );
  if (isResourceNotFound(criterion.error)) return <NotFoundPage />;
  const detail = criterion.data?.data;
  return (
    <PageLayout
      title={detail?.name ?? messages.criterion.title}
      mark={detail && <TargetMark type="criterion" id={detail.id} name={detail.name} size="lg" />}
      badges={detail && <TargetBadges status={detail.status} />}
      subtitle={
        detail?.description && <ProfileDescription>{detail.description}</ProfileDescription>
      }
      actions={detail && <CriterionActions criterion={detail} />}
    >
      <LoadState query={criterion}>
        {({ data, meta }) => (
          <>
            <ProfileNotices notices={noticesOf(data, messages)} />
            <FieldList
              layout="facts"
              fields={[
                [
                  messages.targets.status,
                  data.status === "ACTIVE" ? messages.targets.active : messages.targets.inactive,
                ],
                [messages.criterion.transferEnabled, allowedText(data.transferEnabled, messages)],
                [messages.criterion.exchangeEnabled, allowedText(data.exchangeEnabled, messages)],
                [messages.criterion.buyNowEnabled, allowedText(data.buyNowEnabled, messages)],
              ]}
            />
            <ProfileColumns
              aside={
                <>
                  <CriterionBasicInfo criterion={data} />
                  <AdminsSection admins={data.admins} />
                </>
              }
            >
              <ExchangeRates evaluationCriterionId={data.id} />
              <MonthlySettings settings={data.monthlyEvaluationSettings} meta={meta} />
            </ProfileColumns>
          </>
        )}
      </LoadState>
    </PageLayout>
  );
}

/**
 * 停止中であることと、許可していない操作の案内。
 */
function noticesOf(criterion: EvaluationCriterionDetail, messages: Messages): string[] {
  return [
    ...(criterion.status === "INACTIVE" ? [messages.criterion.inactiveNotice] : []),
    ...(criterion.transferEnabled ? [] : [messages.criterion.transferDisabled]),
    ...(criterion.exchangeEnabled ? [] : [messages.criterion.exchangeDisabled]),
  ];
}

/**
 * 許可するかを、表示する文言にする。
 */
function allowedText(allowed: boolean, messages: Messages): string {
  return allowed ? messages.criterion.allowed : messages.criterion.notAllowed;
}

/**
 * 基本情報。
 * 停止・再開の記録がなければ、その旨を案内する。
 */
function CriterionBasicInfo({ criterion }: Readonly<{ criterion: EvaluationCriterionDetail }>) {
  const messages = useMessages();
  return (
    <BasicInfoSection
      title={messages.criterion.basicInfo}
      id={criterion.id}
      copyIdLabel={messages.copy.criterionId}
      fields={[
        [messages.targets.criterionId, criterion.id],
        [
          messages.criterion.minimumUnit,
          <span key="minimumUnit">
            {formatAmountForDisplay(criterion.minimumUnit)}
            <span className="block text-xs text-muted">
              {messages.criterion.minimumUnitDescription}
            </span>
          </span>,
        ],
        [
          messages.criterion.autoDistributionMode,
          messages.criterion.autoDistributionModes[criterion.autoDistributionMode],
        ],
        [
          messages.targets.relatedUrl,
          criterion.relatedUrl.length === 0 ? null : (
            <RelatedUrls key="relatedUrl" urls={criterion.relatedUrl} />
          ),
        ],
        [messages.targets.createdAt, formatDateTime(criterion.createdAt)],
        [messages.targets.updatedAt, formatDateTime(criterion.updatedAt)],
        [messages.targets.version, String(criterion.version)],
        [messages.targets.updatedBy, <PersonName key="updatedBy" person={criterion.updatedBy} />],
        [
          messages.criterion.statusChangedBy,
          criterion.statusChangedBy === null ? (
            messages.criterion.noStatusChange
          ) : (
            <span key="statusChangedBy">
              <PersonName person={criterion.statusChangedBy} />
              {criterion.statusChangedAt !== null && (
                <span className="block">{formatDateTime(criterion.statusChangedAt)}</span>
              )}
            </span>
          ),
        ],
      ]}
    />
  );
}

// --------------------------------------------------

/**
 * 見出しに置く、利用と管理の操作への導線。
 * 利用者には譲渡・この軸からの交換・この軸への交換を表示し、許可していない操作は無効にする。
 * 許可していない理由は、本文の先頭に案内する。
 * 未ログインで利用できる操作を選ぶと、ログインのモーダルを開き、ログインの後はこの画面へ戻る。
 * 本人が管理できる軸なら、管理画面への導線を表示する。
 */
function CriterionActions({ criterion }: Readonly<{ criterion: EvaluationCriterionDetail }>) {
  const messages = useMessages();
  const user = useSessionUser();
  const editable = useEditableByViewer("EVALUATION_CRITERION", criterion.id);
  if (user === undefined) return <Spinner size="sm" aria-label={messages.loadState.loading} />;
  const evaluationCriterionId = criterion.id;
  const outline = buttonVariants({ variant: "outline" });
  return (
    <>
      {editable && (
        <Link
          to="/criteria/$evaluationCriterionId/manage"
          params={{ evaluationCriterionId }}
          className={outline}
        >
          {messages.criterion.manage}
        </Link>
      )}
      <ActionItem
        label={messages.pageTitles.transfer}
        isAllowed={criterion.transferEnabled}
        link={
          <Link
            to="/settings/transfer"
            search={{ criterion: evaluationCriterionId }}
            className={outline}
          >
            {messages.pageTitles.transfer}
          </Link>
        }
      />
      <ActionItem
        label={messages.criterion.exchangeTo}
        isAllowed={criterion.exchangeEnabled}
        link={
          <Link
            to="/settings/exchange"
            search={{ target: evaluationCriterionId }}
            className={outline}
          >
            {messages.criterion.exchangeTo}
          </Link>
        }
      />
      <ActionItem
        label={messages.criterion.exchangeFrom}
        variant="primary"
        isAllowed={criterion.exchangeEnabled}
        link={
          <Link
            to="/settings/exchange"
            search={{ source: evaluationCriterionId }}
            className={buttonVariants()}
          >
            {messages.criterion.exchangeFrom}
          </Link>
        }
      />
    </>
  );
}

/**
 * 利用の操作の1つ。
 * ログイン中は操作の画面へのリンク、未ログインはログインのモーダルを開くボタンとする。
 */
function ActionItem({
  label,
  variant = "outline",
  isAllowed,
  link,
}: Readonly<{
  label: string;
  variant?: "primary" | "outline";
  isAllowed: boolean;
  link: ReactNode;
}>) {
  const user = useSessionUser();
  const openLogin = useOpenLogin();
  if (isAllowed && user) return link;
  return (
    <Button variant={variant} isDisabled={!isAllowed} onPress={() => openLogin("signIn")}>
      {label}
    </Button>
  );
}

// --------------------------------------------------

/**
 * この軸を交換元または交換先とする交換倍率の先頭と、一覧の画面への導線。
 */
function ExchangeRates({ evaluationCriterionId }: Readonly<{ evaluationCriterionId: string }>) {
  const messages = useMessages();
  const rates = useQuery(exchangeRatesQueryOptions(evaluationCriterionId));
  return (
    <ProfileSection
      title={messages.exchangeRates.title}
      action={
        <Link
          to="/criteria/$evaluationCriterionId/exchange-rates"
          params={{ evaluationCriterionId }}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          {messages.criterion.allExchangeRates}
        </Link>
      }
    >
      <LoadState
        query={rates}
        isEmpty={({ data }) => data.length === 0}
        empty={<EmptyNotice>{messages.exchangeRates.empty}</EmptyNotice>}
      >
        {({ data }) => (
          <ExchangeRateList
            rates={data.slice(0, EXCHANGE_RATE_COUNT)}
            evaluationCriterionId={evaluationCriterionId}
          />
        )}
      </LoadState>
    </ProfileSection>
  );
}

/**
 * 月別評価方式の一覧。
 * 新しい月から20件ずつ表示し、対象月で絞り込める。
 * 非公開の代用元は、名前・ID・リンクを隠して「代用元は非公開」と表示する。
 */
function MonthlySettings({
  settings,
  meta,
}: Readonly<{
  settings: MonthlyEvaluationSetting[];
  meta: { page: number; hasPrevious: boolean; hasNext: boolean };
}>) {
  const messages = useMessages();
  const navigate = Route.useNavigate();
  return (
    <ProfileSection title={messages.criterion.monthlySettings}>
      <MonthFilter />
      {settings.length === 0 ? (
        <EmptyNotice>{messages.criterion.monthlySettingsEmpty}</EmptyNotice>
      ) : (
        <RowList>
          {settings.map((setting) => (
            <Row
              key={setting.evaluationMonth}
              detail={
                setting.evaluationMode === "SUBSTITUTION" ? (
                  <SubstitutionDetail setting={setting} />
                ) : undefined
              }
              end={messages.criterion.evaluationModes[setting.evaluationMode]}
            >
              <span className="tabular-nums">{setting.evaluationMonth}</span>
            </Row>
          ))}
        </RowList>
      )}
      <PageNavigation
        meta={meta}
        onChange={(page) =>
          void navigate({
            search: (previous) => ({ ...previous, page: page === 1 ? undefined : page }),
            resetScroll: false,
          })
        }
      />
    </ProfileSection>
  );
}

/**
 * 代用評価の代用元と係数。
 */
function SubstitutionDetail({ setting }: Readonly<{ setting: MonthlyEvaluationSetting }>) {
  const messages = useMessages();
  const { source, coefficient } = setting;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {source !== undefined &&
        (source.hidden ? (
          <span>{messages.criterion.sourceHidden}</span>
        ) : (
          <span className="flex flex-wrap items-center gap-x-1">
            {messages.criterion.source}
            <CriterionLink id={source.evaluationCriterionId} name={source.name} />
          </span>
        ))}
      {coefficient !== undefined && (
        <span>{formatMessage(messages.criterion.coefficient, { coefficient })}</span>
      )}
    </div>
  );
}

/**
 * 月別評価方式の対象月の絞り込み。
 * `YYYY-MM`の形の月だけを受け付け、絞り込みを変えたら最初のページへ戻す。
 * 形の検査はReact Ariaの`validate`で絞り込む時に行い、入力の途中では誤りを出さない。
 * @see https://react-spectrum.adobe.com/react-aria/forms.html#validation
 */
function MonthFilter() {
  const messages = useMessages();
  const { month } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [input, setInput] = useState(month ?? "");
  // 「戻る」や別の評価軸への移動でURLの対象月が変わったら、入力欄を合わせる。
  const [syncedMonth, setSyncedMonth] = useState(month);
  if (month !== syncedMonth) {
    setSyncedMonth(month);
    setInput(month ?? "");
  }
  return (
    <form
      className="flex items-start gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void navigate({
          search: { month: input === "" ? undefined : input },
          resetScroll: false,
        });
      }}
    >
      <TextField
        aria-label={messages.criterion.month}
        value={input}
        onChange={setInput}
        validate={(value) =>
          value === "" || EVALUATION_MONTH_PATTERN.test(value)
            ? null
            : messages.criterion.monthInvalid
        }
        className="flex-1"
      >
        <Input placeholder={messages.criterion.month} />
        <FieldError />
      </TextField>
      <Button type="submit" variant="outline">
        {messages.criterion.filter}
      </Button>
    </form>
  );
}
