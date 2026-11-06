import {
  Button,
  buttonVariants,
  FieldError,
  Input,
  Label,
  Spinner,
  TextField,
} from "@heroui/react";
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
  PersonName,
  ProfileSection,
  TargetBadges,
} from "../../../components/target-display";
import { formatDateTime } from "../../../i18n/format";
import { formatMessage, type Messages, useMessages } from "../../../i18n/messages";
import { evaluationCriterionQueryOptions } from "../../../query/public-queries";
import { useEditableByViewer } from "../../../query/viewer-queries";
import { searchPageOf, searchTextOf } from "../../../search-params";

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
 * 公開できる設定事項・管理者と更新者・月別評価方式を表示し、利用と管理の操作への導線を置く。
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
  return (
    <PageLayout title={criterion.data?.data.name ?? messages.criterion.title}>
      <div className="mt-4">
        <LoadState query={criterion}>
          {({ data, meta }) => (
            <>
              <CriterionSummary criterion={data} />
              <CriterionActions criterion={data} />
              <CriterionPeople criterion={data} />
              <MonthlySettings settings={data.monthlyEvaluationSettings} meta={meta} />
            </>
          )}
        </LoadState>
      </div>
    </PageLayout>
  );
}

/**
 * 許可するかを、表示する文言にする。
 */
function allowedText(allowed: boolean, messages: Messages): string {
  return allowed ? messages.criterion.allowed : messages.criterion.notAllowed;
}

/**
 * 基本情報と設定。
 */
function CriterionSummary({ criterion }: Readonly<{ criterion: EvaluationCriterionDetail }>) {
  const messages = useMessages();
  return (
    <ProfileSection title={messages.criterion.basicInfo}>
      <div className="flex flex-wrap items-center gap-2">
        <TargetBadges status={criterion.status} />
        <CopyButton value={criterion.id} label={messages.copy.criterionId} />
        <CopyButton
          value={`${window.location.origin}${window.location.pathname}`}
          label={messages.copy.url}
        />
      </div>
      {criterion.status === "INACTIVE" && (
        <p className="text-sm">{messages.criterion.inactiveNotice}</p>
      )}
      <FieldList
        fields={[
          [messages.targets.criterionId, criterion.id],
          [
            messages.targets.description,
            criterion.description === "" ? null : (
              <span key="description" className="whitespace-pre-wrap">
                {criterion.description}
              </span>
            ),
          ],
          [
            messages.targets.relatedUrl,
            criterion.relatedUrl.length === 0 ? null : (
              <ul key="relatedUrl">
                {criterion.relatedUrl.map((url) => (
                  <li key={url}>
                    <ExternalLink href={url} />
                  </li>
                ))}
              </ul>
            ),
          ],
          [
            messages.targets.status,
            criterion.status === "ACTIVE" ? messages.targets.active : messages.targets.inactive,
          ],
          [messages.criterion.transferEnabled, allowedText(criterion.transferEnabled, messages)],
          [messages.criterion.exchangeEnabled, allowedText(criterion.exchangeEnabled, messages)],
          [messages.criterion.buyNowEnabled, allowedText(criterion.buyNowEnabled, messages)],
          [
            messages.criterion.autoDistributionMode,
            messages.criterion.autoDistributionModes[criterion.autoDistributionMode],
          ],
          [
            messages.criterion.minimumUnit,
            <span key="minimumUnit">
              {formatAmountForDisplay(criterion.minimumUnit)}
              <span className="block text-xs text-muted">
                {messages.criterion.minimumUnitDescription}
              </span>
            </span>,
          ],
          [messages.targets.createdAt, formatDateTime(criterion.createdAt)],
          [messages.targets.updatedAt, formatDateTime(criterion.updatedAt)],
          [messages.targets.version, String(criterion.version)],
        ]}
      />
    </ProfileSection>
  );
}

// --------------------------------------------------

/**
 * 利用と管理の操作への導線。
 * 利用者には譲渡・この軸からの交換・この軸への交換を、利用できない場合は理由とともに無効で表示する。
 * 未ログインで利用できる操作を選ぶと、ログインのモーダルを開き、ログインの後はこの画面へ戻る。
 * 本人が管理できる軸なら、管理画面への導線を表示する。
 */
function CriterionActions({ criterion }: Readonly<{ criterion: EvaluationCriterionDetail }>) {
  const messages = useMessages();
  const editable = useEditableByViewer("EVALUATION_CRITERION", criterion.id);
  const evaluationCriterionId = criterion.id;
  return (
    <ProfileSection title={messages.criterion.actions}>
      <ul className="flex flex-col gap-3">
        <ActionItem
          disabledReason={criterion.transferEnabled ? null : messages.criterion.transferDisabled}
          link={
            <Link
              to="/settings/transfer"
              search={{ criterion: evaluationCriterionId }}
              className={buttonVariants({ variant: "secondary" })}
            >
              {messages.criterion.transfer}
            </Link>
          }
          label={messages.criterion.transfer}
        />
        <ActionItem
          disabledReason={criterion.exchangeEnabled ? null : messages.criterion.exchangeDisabled}
          link={
            <Link
              to="/settings/exchange"
              search={{ source: evaluationCriterionId }}
              className={buttonVariants({ variant: "secondary" })}
            >
              {messages.criterion.exchangeFrom}
            </Link>
          }
          label={messages.criterion.exchangeFrom}
        />
        <ActionItem
          disabledReason={criterion.exchangeEnabled ? null : messages.criterion.exchangeDisabled}
          link={
            <Link
              to="/settings/exchange"
              search={{ target: evaluationCriterionId }}
              className={buttonVariants({ variant: "secondary" })}
            >
              {messages.criterion.exchangeTo}
            </Link>
          }
          label={messages.criterion.exchangeTo}
        />
      </ul>
      <div className="flex flex-wrap gap-4 text-sm">
        <Link
          to="/criteria/$evaluationCriterionId/exchange-rates"
          params={{ evaluationCriterionId }}
          className="underline"
        >
          {messages.criterion.exchangeRates}
        </Link>
        <Link
          to="/criteria/$evaluationCriterionId/exchange-rates"
          params={{ evaluationCriterionId }}
          search={{ direction: "SOURCE" }}
          className="underline"
        >
          {messages.criterion.exchangeRatesFrom}
        </Link>
        <Link
          to="/criteria/$evaluationCriterionId/exchange-rates"
          params={{ evaluationCriterionId }}
          search={{ direction: "TARGET" }}
          className="underline"
        >
          {messages.criterion.exchangeRatesTo}
        </Link>
      </div>
      {editable && (
        <div>
          <Link
            to="/criteria/$evaluationCriterionId/manage"
            params={{ evaluationCriterionId }}
            className={buttonVariants({ variant: "primary" })}
          >
            {messages.criterion.manage}
          </Link>
        </div>
      )}
    </ProfileSection>
  );
}

/**
 * 利用の操作の1つ。
 * 利用できない操作は、無効のボタンと理由を表示する。
 * ログイン中は操作の画面へのリンク、未ログインはログインのモーダルを開くボタンとし、ログインの有無が確定するまでは読み込み中を表示する。
 */
function ActionItem({
  disabledReason,
  link,
  label,
}: Readonly<{ disabledReason: string | null; link: ReactNode; label: string }>) {
  const messages = useMessages();
  const user = useSessionUser();
  const openLogin = useOpenLogin();
  return (
    <li className="flex flex-wrap items-center gap-2">
      {disabledReason !== null ? (
        <>
          <Button variant="secondary" isDisabled>
            {label}
          </Button>
          <span className="text-sm">{disabledReason}</span>
        </>
      ) : user === undefined ? (
        <Spinner size="sm" aria-label={messages.loadState.loading} />
      ) : user ? (
        link
      ) : (
        <Button variant="secondary" onPress={() => openLogin("signIn")}>
          {label}
        </Button>
      )}
    </li>
  );
}

// --------------------------------------------------

/**
 * 管理者・最終更新者・最後に停止や再開をした人。
 * 非公開の人物は「非公開のユーザー」と表示し、停止・再開の記録がなければその旨を案内する。
 */
function CriterionPeople({ criterion }: Readonly<{ criterion: EvaluationCriterionDetail }>) {
  const messages = useMessages();
  return (
    <ProfileSection title={messages.criterion.people}>
      <h3 className="font-bold">{messages.targets.admins}</h3>
      <ul className="text-sm">
        {criterion.admins.map((admin, index) => (
          // 隠す管理者はIDを持たないため、追加日時の順で区別する。
          // oxlint-disable-next-line react/no-array-index-key
          <li key={index}>
            <PersonName person={admin} />{" "}
            <span className="text-xs text-muted">
              {formatMessage(messages.targets.addedAt, { addedAt: formatDateTime(admin.addedAt) })}
            </span>
          </li>
        ))}
      </ul>
      <FieldList
        fields={[
          [messages.targets.updatedBy, <PersonName key="updatedBy" person={criterion.updatedBy} />],
          [
            messages.criterion.statusChangedBy,
            criterion.statusChangedBy === null ? (
              messages.criterion.noStatusChange
            ) : (
              <span key="statusChangedBy">
                <PersonName person={criterion.statusChangedBy} />
                {criterion.statusChangedAt !== null &&
                  ` ${formatDateTime(criterion.statusChangedAt)}`}
              </span>
            ),
          ],
        ]}
      />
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
        <p className="text-sm">{messages.criterion.monthlySettingsEmpty}</p>
      ) : (
        <ul className="divide-y divide-separator text-sm">
          {settings.map((setting) => (
            <li key={setting.evaluationMonth} className="flex flex-wrap items-center gap-2 py-2">
              <span className="font-bold">{setting.evaluationMonth}</span>
              <span>{messages.criterion.evaluationModes[setting.evaluationMode]}</span>
              {setting.source !== undefined &&
                (setting.source.hidden ? (
                  <span>{messages.criterion.sourceHidden}</span>
                ) : (
                  <span>
                    {messages.criterion.source}
                    <CriterionLink
                      id={setting.source.evaluationCriterionId}
                      name={setting.source.name}
                    />
                  </span>
                ))}
              {setting.coefficient !== undefined && (
                <span>
                  {formatMessage(messages.criterion.coefficient, {
                    coefficient: setting.coefficient,
                  })}
                </span>
              )}
            </li>
          ))}
        </ul>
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
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void navigate({
          search: { month: input === "" ? undefined : input },
          resetScroll: false,
        });
      }}
    >
      <TextField
        value={input}
        onChange={setInput}
        validate={(value) =>
          value === "" || EVALUATION_MONTH_PATTERN.test(value)
            ? null
            : messages.criterion.monthInvalid
        }
        className="w-48"
      >
        <Label>{messages.criterion.month}</Label>
        <Input placeholder="2026-11" />
        <FieldError />
      </TextField>
      <Button type="submit" variant="secondary">
        {messages.criterion.filter}
      </Button>
    </form>
  );
}
