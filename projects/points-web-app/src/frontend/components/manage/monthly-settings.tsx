import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button, Spinner } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import {
  type Control,
  type UseFieldArrayReturn,
  type UseFormReturn,
  useFieldArray,
  useForm,
  useWatch,
} from "react-hook-form";
import * as v from "valibot";

import type { MonthlyEvaluationSettingCsvPreview } from "../../../shared/contracts/csv-import";
import type {
  EvaluationCriterionDetail,
  MonthlyEvaluationSetting,
} from "../../../shared/contracts/evaluation-criterion";
import type {
  MonthlyEvaluationPreview,
  MonthlyEvaluationPreviewMonth,
  MonthlyEvaluationSettingResult,
} from "../../../shared/contracts/monthly-evaluation-setting";
import { amountTextSchema } from "../../../shared/schemas/common";
import { MONTHLY_EVALUATION_SETTING_ITEM_LIMIT } from "../../../shared/schemas/monthly-evaluation-setting";
import { formatAmountForDisplay } from "../../../shared/utils/amount-display";
import { ApiError } from "../../api/api-client";
import { formatMessage, type Messages, useMessages } from "../../i18n/messages";
import { apiQueryOptions } from "../../query/api-query";
import { managedCriterionQueryOptions } from "../../query/management-queries";
import {
  type PreviewCommit,
  type StoppedCommit,
  usePreviewCommit,
} from "../../query/use-preview-commit";
import { DeltaAmount } from "../amount";
import {
  CompletionNotice,
  ConfirmationPanel,
  FormActions,
  WarningNotice,
} from "../confirmation-panel";
import { CsvAmountTotals, CsvImport } from "../csv-import";
import { DataTable, HiddenCells } from "../data-table";
import { RadioFormField, TextFormField } from "../form-fields";
import { InputTabs } from "../input-tabs";
import { PageNavigation } from "../page-navigation";
import { ProblemMessage } from "../problem-message";
import { EmptyNotice, Row, RowList } from "../row-list";
import { FieldList, ProfileSection } from "../target-display";
import { useUnsavedChanges } from "../unsaved-changes";
import { Item, ItemList } from "./item-list";
import { ReceiptStatus } from "./receipt-status";
import { recipientTextOf } from "./recipient-text";
import { FieldPair } from "./target-fields";
import { useListFocus } from "./use-list-focus";

/**
 * 評価軸の管理画面の、月別評価方式のタブ。
 * 今の月別設定を新しい月から20件ずつ表示し、最大12か月の方式・代用元・係数の変更と再計算を、試算してから確定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ../../routes/criteria/$evaluationCriterionId/manage-monthly.test.tsx
 */

// --------------------------------------------------
// 入力の形と検証

/**
 * 評価軸の管理画面の経路。
 * 今の月別設定のページを、管理画面のURLのクエリで持つ。
 */
const manageRoute = getRouteApi("/criteria/$evaluationCriterionId/manage");

/**
 * 評価方式。
 */
const EVALUATION_MODES = ["DIRECT", "SUBSTITUTION"] as const;

/**
 * 1か月の入力の検証。
 * 代用評価は符号付きの係数を必須とし、代用元の空欄は今の代用元のままとして送らない。
 * 直接評価は代用元と係数を送らない。
 */
const monthlyItemSchema = v.pipe(
  v.object({
    evaluationMonth: v.pipe(
      v.string(),
      v.regex(/^\d{4}-(0[1-9]|1[0-2])$/, "EVALUATION_MONTH_INVALID"),
    ),
    evaluationMode: v.picklist(EVALUATION_MODES),
    sourceEvaluationCriterionId: v.string(),
    coefficient: v.string(),
  }),
  v.forward(
    v.check(
      (item) => item.evaluationMode === "DIRECT" || v.is(amountTextSchema, item.coefficient),
      "INVALID_AMOUNT",
    ),
    ["coefficient"],
  ),
  v.transform((item) =>
    item.evaluationMode === "DIRECT"
      ? { evaluationMonth: item.evaluationMonth, evaluationMode: "DIRECT" as const }
      : {
          evaluationMonth: item.evaluationMonth,
          evaluationMode: "SUBSTITUTION" as const,
          coefficient: item.coefficient,
          ...(item.sourceEvaluationCriterionId.trim() === ""
            ? {}
            : { sourceEvaluationCriterionId: item.sourceEvaluationCriterionId.trim() }),
        },
  ),
);

/**
 * 月別評価方式のフォームの検証。
 */
const monthlyFormSchema = v.object({
  items: v.pipe(
    v.array(monthlyItemSchema),
    v.minLength(1),
    v.maxLength(MONTHLY_EVALUATION_SETTING_ITEM_LIMIT),
  ),
});

/**
 * 月別評価方式のフォームの入力の値。
 */
type MonthlyFormInput = v.InferInput<typeof monthlyFormSchema>;

/**
 * 月別評価方式のフォームの検証した値。
 */
type MonthlyForm = v.InferOutput<typeof monthlyFormSchema>;

/**
 * 月別評価方式の試算・確定の本文の、`validationHash`を除いた項目。
 * 各月に、新しい月は`null`、既存の月は今の`version`を`expectedVersion`として加える。
 */
type MonthlyRequest = {
  items: (MonthlyForm["items"][number] & { expectedVersion: number | null })[];
};

/**
 * 月別評価方式の試算と確定の操作の状態。
 */
type MonthlyPreviewCommit = PreviewCommit<
  MonthlyRequest,
  MonthlyEvaluationPreview,
  MonthlyEvaluationSettingResult
>;

/**
 * 追加した月の初期値。
 */
const NEW_ITEM: MonthlyFormInput["items"][number] = {
  evaluationMonth: "",
  evaluationMode: "DIRECT",
  sourceEvaluationCriterionId: "",
  coefficient: "",
};

/**
 * 月別評価方式のCSVの列。
 * テンプレートの列の順とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const CSV_COLUMNS = [
  "targetEvaluationCriterionId",
  "evaluationMonth",
  "evaluationMode",
  "sourceEvaluationCriterionId",
  "coefficient",
  "expectedVersion",
] as const;

/**
 * 月別評価方式のCSVの入力例。
 * 新しい月の代用評価と、既存の月の直接評価への切り替えの2行とする。
 */
const CSV_EXAMPLE = [
  CSV_COLUMNS.join(","),
  "criterion_1,2026-11,SUBSTITUTION,criterion_2,0.5,",
  "criterion_1,2026-10,DIRECT,,,2",
].join("\n");

/**
 * 今の月別設定から、再計算・変更のフォームの1か月を作る。
 * 非公開の代用元はIDを持たないため、代用元を空欄（今の代用元のまま）にする。
 */
function itemOf(setting: MonthlyEvaluationSetting): MonthlyFormInput["items"][number] {
  return {
    evaluationMonth: setting.evaluationMonth,
    evaluationMode: setting.evaluationMode,
    sourceEvaluationCriterionId:
      setting.source === undefined || setting.source.hidden
        ? ""
        : setting.source.evaluationCriterionId,
    coefficient: setting.coefficient ?? "",
  };
}

/**
 * 月別評価方式の失敗の、次の操作の案内。
 * 前の訂正が終わっていない月と、代用元の確定が終わっていない月は、待ってから試算し直すよう示す。
 */
function hintOf(error: unknown, messages: Messages): string | null {
  if (!(error instanceof ApiError)) return null;
  if (error.code === "MONTHLY_EVALUATION_IN_PROGRESS")
    return messages.monthlySettings.inProgressHint;
  if (error.code === "SUBSTITUTION_SOURCE_NOT_CONFIRMED") {
    return messages.monthlySettings.sourceNotConfirmedHint;
  }
  return null;
}

// --------------------------------------------------

/**
 * 月別評価方式のタブ。
 */
export function MonthlySettingsPanel({
  userId,
  criterion,
  meta,
}: Readonly<{
  userId: string;
  criterion: EvaluationCriterionDetail;
  meta: { page: number; hasPrevious: boolean; hasNext: boolean };
}>) {
  const messages = useMessages();
  const form = useForm<MonthlyFormInput, unknown, MonthlyForm>({
    resolver: valibotResolver(monthlyFormSchema),
    defaultValues: { items: [] },
  });
  const items = useFieldArray({ control: form.control, name: "items" });
  return (
    <>
      <p className="text-muted">{messages.monthlySettings.description}</p>
      <InputTabs
        userId={userId}
        csvOperation="monthly-evaluation-settings"
        form={
          <div className="flex flex-col gap-7">
            <ProfileSection title={messages.monthlySettings.currentTitle}>
              <CurrentMonthlySettings
                settings={criterion.monthlyEvaluationSettings}
                meta={meta}
                onEdit={(setting) => {
                  const values = form.getValues("items");
                  if (values.some((item) => item.evaluationMonth === setting.evaluationMonth)) {
                    return;
                  }
                  if (values.length >= MONTHLY_EVALUATION_SETTING_ITEM_LIMIT) return;
                  items.append(itemOf(setting));
                }}
              />
            </ProfileSection>
            <MonthlySettingsForm userId={userId} criterion={criterion} form={form} items={items} />
          </div>
        }
        csv={
          <CsvImport<MonthlyEvaluationSettingCsvPreview>
            userId={userId}
            operation="monthly-evaluation-settings"
            columns={CSV_COLUMNS.map((name) => ({
              name,
              description: messages.monthlySettings.csvColumns[name],
            }))}
            example={CSV_EXAMPLE}
            renderSummary={(preview) => (
              <CsvAmountTotals
                totals={preview.amountTotals}
                criterionNames={new Map([[criterion.id, criterion.name]])}
              />
            )}
            renderRows={(preview) => <MonthlyCsvRows preview={preview} />}
          />
        }
      />
    </>
  );
}

/**
 * 今の月別設定の一覧と、ページ送り。
 * 各月から、今の方式・代用元・係数を入れた再計算・変更の入力を加えられる。
 * 非公開の代用元は、名前・ID・リンクを隠して「代用元は非公開」と表示する。
 */
function CurrentMonthlySettings({
  settings,
  meta,
  onEdit,
}: Readonly<{
  settings: MonthlyEvaluationSetting[];
  meta: { page: number; hasPrevious: boolean; hasNext: boolean };
  onEdit: (setting: MonthlyEvaluationSetting) => void;
}>) {
  const messages = useMessages();
  const navigate = manageRoute.useNavigate();
  if (settings.length === 0) {
    return <EmptyNotice>{messages.criterion.monthlySettingsEmpty}</EmptyNotice>;
  }
  return (
    <>
      <RowList label={messages.monthlySettings.currentTitle}>
        {settings.map((setting) => (
          <Row
            key={setting.evaluationMonth}
            detail={<MonthlySettingText setting={setting} />}
            end={
              <Button
                size="sm"
                variant="ghost"
                aria-label={formatMessage(messages.monthlySettings.edit, {
                  month: setting.evaluationMonth,
                })}
                onPress={() => onEdit(setting)}
              >
                {messages.monthlySettings.editShort}
              </Button>
            }
          >
            <span className="font-semibold tabular-nums">{setting.evaluationMonth}</span>
          </Row>
        ))}
      </RowList>
      <PageNavigation
        meta={meta}
        onChange={(page) =>
          // 入力中の月は別のページの月を足すために残すため、ページ送りでは破棄の確認を出さない。
          void navigate({
            search: (previous) => ({ ...previous, page: page === 1 ? undefined : page }),
            resetScroll: false,
            ignoreBlocker: true,
          })
        }
      />
    </>
  );
}

/**
 * 今の月別設定の1か月の、方式・代用元・係数・更新番号。
 */
function MonthlySettingText({ setting }: Readonly<{ setting: MonthlyEvaluationSetting }>) {
  const messages = useMessages();
  const { source, coefficient } = setting;
  return (
    <div className="flex flex-wrap gap-x-3">
      <span>{messages.criterion.evaluationModes[setting.evaluationMode]}</span>
      {source !== undefined &&
        (source.hidden ? (
          <span>{messages.criterion.sourceHidden}</span>
        ) : (
          <span>
            {messages.criterion.source}
            <Link
              to="/criteria/$evaluationCriterionId"
              params={{ evaluationCriterionId: source.evaluationCriterionId }}
              className="hover:underline"
            >
              {formatMessage(messages.common.nameWithId, {
                name: source.name,
                id: source.evaluationCriterionId,
              })}
            </Link>
          </span>
        ))}
      {coefficient !== undefined && (
        <span>{formatMessage(messages.criterion.coefficient, { coefficient })}</span>
      )}
      <span>{`${messages.targets.version} ${setting.version}`}</span>
    </div>
  );
}

/**
 * 月別評価方式の入力の項目の見出し。
 * APIの入力エラーの項目名も、何件目のどの項目かで示す。
 */
function itemFieldLabels(messages: Messages, itemCount: number): Record<string, string> {
  const labels: Record<string, string> = {};
  const fields = messages.monthlySettings.fields;
  for (let index = 0; index < itemCount; index += 1) {
    const label = (template: string) => formatMessage(template, { index: index + 1 });
    labels[`items.${index}`] = label(messages.monthlySettings.item);
    labels[`items.${index}.evaluationMonth`] = label(fields.evaluationMonth);
    labels[`items.${index}.evaluationMode`] = label(fields.evaluationMode);
    labels[`items.${index}.sourceEvaluationCriterionId`] = label(
      fields.sourceEvaluationCriterionId,
    );
    labels[`items.${index}.coefficient`] = label(fields.coefficient);
  }
  return labels;
}

/**
 * 一部の月を確定した後の失敗の、確定した最後の月。
 * Problem Detailsの`lastCompletedMonth`とし、なければ`null`とする。
 */
function lastCompletedMonthOf(error: unknown): string | null {
  if (!(error instanceof ApiError) || error.problem === null) return null;
  const lastCompletedMonth: unknown = Reflect.get(error.problem, "lastCompletedMonth");
  return typeof lastCompletedMonth === "string" ? lastCompletedMonth : null;
}

/**
 * 月別評価方式の失敗と、次の操作の案内。
 * 一部の月を確定した後に止めた確定では、フォームから外した月か、試算し直す月を示す。
 */
function MonthlyProblem({
  error,
  itemCount,
  stopped = null,
}: Readonly<{ error: unknown; itemCount: number; stopped?: StoppedCommit | null }>) {
  const messages = useMessages();
  const hint = hintOf(error, messages);
  const lastCompletedMonth = lastCompletedMonthOf(error);
  return (
    <ProblemMessage error={error} fieldLabels={itemFieldLabels(messages, itemCount)}>
      {hint !== null && <p>{hint}</p>}
      {stopped !== null && lastCompletedMonth !== null && (
        <p>
          {stopped.inputKept
            ? messages.monthlySettings.stoppedKeptRemaining
            : formatMessage(messages.monthlySettings.stoppedReenter, {
                month: lastCompletedMonth,
              })}
        </p>
      )}
    </ProblemMessage>
  );
}

/**
 * 月別評価方式の変更・再計算のフォームと試算。
 * 試算の前に、各月の今の`version`を月の絞り込みで取得し直し、新しい月は`null`とする。
 * 確定は`PATCH`に`Idempotency-Key`を付けて送り、続きの月があれば同じキーで自動で再送する。
 */
function MonthlySettingsForm({
  userId,
  criterion,
  form,
  items,
}: Readonly<{
  userId: string;
  criterion: EvaluationCriterionDetail;
  form: UseFormReturn<MonthlyFormInput, unknown, MonthlyForm>;
  items: UseFieldArrayReturn<MonthlyFormInput, "items">;
}>) {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const [isCompleted, setIsCompleted] = useState(false);
  const [lookupError, setLookupError] = useState<unknown>(null);
  const path = `/evaluation-criteria/${encodeURIComponent(criterion.id)}/monthly-evaluation-settings`;
  const operation = usePreviewCommit<
    MonthlyRequest,
    MonthlyEvaluationPreview,
    MonthlyEvaluationSettingResult
  >({
    userId,
    operationId: "updateMonthlyEvaluationSettings",
    previewPath: `${path}/preview`,
    commitPath: path,
    commitMethod: "PATCH",
    onCompleted: () => {
      setIsCompleted(true);
      form.reset({ items: [] });
    },
    onStopped: (error) => {
      // 月は古い月から順に確定するため、確定した最後の月までをフォームから外す。
      // 初期値は保ち、残りの月を未保存の入力として扱う。
      const lastCompletedMonth = lastCompletedMonthOf(error) ?? "";
      form.reset(
        {
          items: form
            .getValues("items")
            .filter((item) => item.evaluationMonth > lastCompletedMonth),
        },
        { keepDefaultValues: true },
      );
    },
  });
  useUnsavedChanges(form.formState.isDirty || operation.request !== null, () => {
    form.reset({ items: [] });
    operation.cancel();
  });

  /**
   * 評価対象月の今の`version`を返す。
   * 設定のない月は`null`とする。
   */
  const versionOf = async (month: string) => {
    const body = await queryClient.fetchQuery(
      managedCriterionQueryOptions(criterion.id, { month }),
    );
    return (
      body.data.monthlyEvaluationSettings.find((setting) => setting.evaluationMonth === month)
        ?.version ?? null
    );
  };

  if (operation.request !== null) {
    return <MonthlyConfirmation path={path} operation={operation} />;
  }
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) =>
        void form.handleSubmit(async (values) => {
          setIsCompleted(false);
          setLookupError(null);
          try {
            const versions = await Promise.all(
              values.items.map((item) => versionOf(item.evaluationMonth)),
            );
            operation.start({
              items: values.items.map((item, index) => ({
                ...item,
                expectedVersion: versions[index] ?? null,
              })),
            });
          } catch (error) {
            setLookupError(error);
          }
        })(event)
      }
    >
      {isCompleted && <CompletionNotice title={messages.monthlySettings.completed} />}
      {/* 開き直して自動で再開した確定は、確認を開いていないため入力の上に進み具合を示す。 */}
      {operation.commit.isPending && (
        <output className="flex flex-col gap-1">
          <Spinner aria-label={messages.loadState.loading} />
          <span>{messages.monthlySettings.resuming}</span>
          <MonthlyProgress commit={operation.commit} />
        </output>
      )}
      {operation.commitError !== null && (
        <MonthlyProblem
          error={operation.commitError}
          itemCount={MONTHLY_EVALUATION_SETTING_ITEM_LIMIT}
          stopped={operation.stopped}
        />
      )}
      {lookupError !== null && <ProblemMessage error={lookupError} />}
      <MonthlyItemFields control={form.control} items={items} />
      <FormActions>
        {/* 再開した確定が終わるまでは、新しい試算を始めさせない。 */}
        <Button
          type="submit"
          isDisabled={
            items.fields.length === 0 || form.formState.isSubmitting || operation.commit.isPending
          }
        >
          {messages.monthlySettings.preview}
        </Button>
      </FormActions>
    </form>
  );
}

/**
 * 各月の入力欄。
 * 代用評価の月だけ、代用元と係数の入力欄を表示する。
 */
function MonthlyItemFields({
  control,
  items,
}: Readonly<{
  control: Control<MonthlyFormInput, unknown, MonthlyForm>;
  items: UseFieldArrayReturn<MonthlyFormInput, "items">;
}>) {
  const messages = useMessages();
  const values = useWatch({ control, name: "items" });
  const { listRef, addButtonRef, afterRemove } = useListFocus();
  const fields = messages.monthlySettings.fields;
  return (
    <ProfileSection
      title={messages.monthlySettings.formTitle}
      action={
        <Button
          ref={addButtonRef}
          size="sm"
          variant="ghost"
          isDisabled={items.fields.length >= MONTHLY_EVALUATION_SETTING_ITEM_LIMIT}
          onPress={() => items.append(NEW_ITEM)}
        >
          <Plus aria-hidden="true" />
          {messages.monthlySettings.addMonth}
        </Button>
      }
    >
      {items.fields.length === 0 ? (
        <EmptyNotice>{messages.monthlySettings.formEmpty}</EmptyNotice>
      ) : (
        <ItemList listRef={listRef}>
          {items.fields.map((field, index) => {
            const label = (template: string) => formatMessage(template, { index: index + 1 });
            return (
              <Item
                key={field.id}
                removeLabel={label(messages.monthlySettings.remove)}
                onRemove={() => {
                  afterRemove(index);
                  items.remove(index);
                }}
              >
                <FieldPair>
                  <TextFormField
                    control={control}
                    name={`items.${index}.evaluationMonth`}
                    label={label(fields.evaluationMonth)}
                  />
                  <RadioFormField
                    control={control}
                    name={`items.${index}.evaluationMode`}
                    label={label(fields.evaluationMode)}
                    options={EVALUATION_MODES.map((value) => ({
                      value,
                      label: messages.criterion.evaluationModes[value],
                    }))}
                  />
                </FieldPair>
                {values[index]?.evaluationMode === "SUBSTITUTION" && (
                  <FieldPair>
                    <TextFormField
                      control={control}
                      name={`items.${index}.sourceEvaluationCriterionId`}
                      label={label(fields.sourceEvaluationCriterionId)}
                      description={messages.monthlySettings.sourceDescription}
                    />
                    <TextFormField
                      control={control}
                      name={`items.${index}.coefficient`}
                      label={label(fields.coefficient)}
                      description={messages.monthlySettings.coefficientDescription}
                      inputMode="decimal"
                    />
                  </FieldPair>
                )}
              </Item>
            );
          })}
        </ItemList>
      )}
    </ProfileSection>
  );
}

/**
 * 1か月の方式・代用元・係数の文。
 */
function settingTextOf(
  value: MonthlyEvaluationPreviewMonth["proposed"],
  messages: Messages,
): string {
  const parts = [messages.criterion.evaluationModes[value.evaluationMode]];
  if (value.sourceEvaluationCriterion !== null) {
    parts.push(
      value.sourceEvaluationCriterion.hidden
        ? messages.criterion.sourceHidden
        : `${messages.criterion.source}${formatMessage(messages.common.nameWithId, {
            name: value.sourceEvaluationCriterion.name,
            id: value.sourceEvaluationCriterion.evaluationCriterionId,
          })}`,
    );
  }
  if (value.coefficient !== null) {
    parts.push(formatMessage(messages.criterion.coefficient, { coefficient: value.coefficient }));
  }
  return parts.join(messages.common.listSeparator);
}

/**
 * 1か月の受取先の数・未受領の数・増減の正負別の合計の文。
 */
function summaryTextOf(
  summary: MonthlyEvaluationPreviewMonth["summary"],
  messages: Messages,
): string {
  return formatMessage(messages.monthlySettings.summary, {
    recipientCount: summary.recipientCount,
    unclaimedCount: summary.unclaimedCount,
    positiveTotal: formatAmountForDisplay(summary.positiveTotal),
    negativeTotal: formatAmountForDisplay(summary.negativeTotal),
  });
}

/**
 * 月別評価方式の試算の確認。
 * 月ごとの今の設定・変更後の設定・受取先の数・未受領の数・増減の正負別の合計と、受取先ごとの増減を20件ずつ表示する。
 * 受取先ごとの増減の2ページ目以降は、同じ内容の試算をページを指定して取得する。
 */
function MonthlyConfirmation({
  path,
  operation,
}: Readonly<{
  path: string;
  operation: MonthlyPreviewCommit;
}>) {
  const messages = useMessages();
  const { preview, commit, request } = operation;
  const [page, setPage] = useState(1);
  const otherPage = useQuery({
    ...apiQueryOptions<{
      data: MonthlyEvaluationPreview;
      meta: { page: number; hasPrevious: boolean; hasNext: boolean };
    }>({
      path: `${path}/preview`,
      body: { ...request, page },
      access: "session",
      keepPreviousPage: true,
    }),
    enabled: page > 1,
  });
  const changes = page === 1 ? preview.data?.changes : otherPage.data?.data.changes;
  // 2ページ目以降の取得中・失敗の間も、前のページへ戻れるようページ送りを残す。
  const changesMeta =
    page === 1
      ? { page: 1, hasPrevious: false, hasNext: operation.previewPage?.hasNext ?? false }
      : (otherPage.data?.meta ?? { page, hasPrevious: true, hasNext: false });
  const itemCount = request?.items.length ?? 0;
  return (
    <ConfirmationPanel
      actions={
        <>
          <Button variant="outline" isDisabled={commit.isPending} onPress={operation.cancel}>
            {messages.form.edit}
          </Button>
          <Button
            isDisabled={preview.data === undefined || preview.isPending}
            isPending={commit.isPending}
            onPress={operation.confirm}
          >
            {messages.form.commit}
          </Button>
        </>
      }
    >
      {operation.confirmationChanged && <WarningNotice title={messages.form.confirmationChanged} />}
      {preview.isPending && <Spinner aria-label={messages.loadState.loading} />}
      {preview.isError && <MonthlyProblem error={preview.error} itemCount={itemCount} />}
      {preview.data !== undefined && (
        <>
          {preview.data.months.map((month) => (
            <div key={month.evaluationMonth}>
              <h3 className="font-semibold tabular-nums">{month.evaluationMonth}</h3>
              <FieldList
                layout="summary"
                fields={[
                  [
                    messages.manage.before,
                    month.current === null
                      ? messages.monthlySettings.newMonth
                      : settingTextOf(month.current, messages),
                  ],
                  [messages.manage.after, settingTextOf(month.proposed, messages)],
                  [messages.monthlySettings.summaryHeading, summaryTextOf(month.summary, messages)],
                ]}
              />
            </div>
          ))}
          <h3 className="font-semibold">{messages.monthlySettings.changes}</h3>
          <p className="text-[13px] text-muted">{messages.monthlySettings.changesDescription}</p>
          {otherPage.isError && <ProblemMessage error={otherPage.error} />}
          {changes !== undefined && <MonthlyChanges changes={changes} />}
          <PageNavigation meta={changesMeta} onChange={setPage} />
        </>
      )}
      {commit.isPending && (
        <output className="block">
          <MonthlyProgress commit={commit} />
        </output>
      )}
      {commit.retryWaitSeconds !== null && (
        <output className="block">
          {formatMessage(messages.csv.waitingRetry, { seconds: commit.retryWaitSeconds })}
        </output>
      )}
      {operation.commitError !== null && (
        <MonthlyProblem error={operation.commitError} itemCount={itemCount} />
      )}
    </ConfirmationPanel>
  );
}

/**
 * 確定中の未完了の進み具合。
 * 続きの月を送っていることと、確定した最後の月を示す。
 */
function MonthlyProgress({ commit }: Readonly<{ commit: MonthlyPreviewCommit["commit"] }>) {
  const messages = useMessages();
  if (commit.progress?.completion !== "INCOMPLETE") return null;
  return (
    <span>
      {messages.monthlySettings.incomplete}
      {commit.progress.lastCompletedMonth !== null &&
        formatMessage(messages.monthlySettings.completedThrough, {
          month: commit.progress.lastCompletedMonth,
        })}
    </span>
  );
}

/**
 * 受取先ごとの増減の1ページ。
 * 本人が決まった受取先はユーザーIDとプロフィールへのリンク、決まっていない受取先は入力した宛先を示す。
 */
function MonthlyChanges({ changes }: Readonly<{ changes: MonthlyEvaluationPreview["changes"] }>) {
  const messages = useMessages();
  return (
    <DataTable
      label={messages.monthlySettings.changes}
      columns={[
        { label: messages.directEvaluations.evaluationMonth, isWideOnly: true },
        { label: messages.directEvaluations.recipient },
        { label: messages.monthlySettings.amounts, isNumber: true, isWideOnly: true },
        { label: messages.monthlySettings.delta, isNumber: true },
        { label: messages.directEvaluations.receipt, isWideOnly: true },
      ]}
      rows={changes.map((change, index) => ({
        // 受取先は、本人のIDか入力した宛先のどちらかで示すため、並び順で区別する。
        key: index,
        cells: [
          change.evaluationMonth,
          <span key="recipient" className="block min-w-32 wrap-anywhere">
            {change.recipientUserId !== null ? (
              <Link
                to="/user-profile/$userId"
                params={{ userId: change.recipientUserId }}
                className="font-semibold hover:underline"
              >
                {change.recipientUserId}
              </Link>
            ) : (
              change.recipient !== null && recipientTextOf(change.recipient)
            )}
          </span>,
          amountsTextOf(change),
          <DeltaAmount key="delta" value={change.deltaAmount} />,
          <ReceiptStatus key="receipt" status={change.receiptStatus} />,
        ],
        narrowDetail: (
          <HiddenCells
            cells={[
              {
                label: messages.directEvaluations.evaluationMonth,
                value: change.evaluationMonth,
              },
              { label: messages.monthlySettings.amounts, value: amountsTextOf(change) },
              {
                label: messages.directEvaluations.receipt,
                value: <ReceiptStatus status={change.receiptStatus} />,
              },
            ]}
          />
        ),
      }))}
    />
  );
}

/**
 * 確定の前後の額。
 */
function amountsTextOf(change: MonthlyEvaluationPreview["changes"][number]): string {
  return `${formatAmountForDisplay(change.currentAmount)} → ${formatAmountForDisplay(change.newAmount)}`;
}

/**
 * 月別評価方式のCSVの行ごとの確認の内容。
 */
function MonthlyCsvRows({ preview }: Readonly<{ preview: MonthlyEvaluationSettingCsvPreview }>) {
  const messages = useMessages();
  return (
    <DataTable
      label={messages.csv.rows}
      columns={[
        { label: messages.csv.row, isNumber: true },
        { label: messages.targets.criterionId },
        { label: messages.directEvaluations.evaluationMonth },
        { label: messages.manage.before },
        { label: messages.manage.after },
        { label: messages.monthlySettings.summaryHeading },
      ]}
      rows={preview.rows.map((row) => ({
        key: row.row,
        cells: [
          row.row,
          row.evaluationCriterionId,
          row.evaluationMonth,
          row.current === null
            ? messages.monthlySettings.newMonth
            : settingTextOf(row.current, messages),
          settingTextOf(row.proposed, messages),
          summaryTextOf(row.summary, messages),
        ],
      }))}
      isOneLine
    />
  );
}
