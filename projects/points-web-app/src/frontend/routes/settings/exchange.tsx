import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button, Spinner } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { ArrowDownUp } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type UseFormReturn, useController, useForm, useWatch } from "react-hook-form";
import * as v from "valibot";

import type { ExchangeCsvPreview } from "../../../shared/contracts/csv-import";
import type { ExchangePreview, ExchangeResult } from "../../../shared/contracts/exchange";
import { positiveAmountTextSchema } from "../../../shared/schemas/common";
import { EXCHANGE_SAME_CRITERION_CODE } from "../../../shared/schemas/exchange";
import { formatAmountForDisplay } from "../../../shared/utils/amount-display";
import { Amount } from "../../components/amount";
import {
  CompletionNotice,
  ConfirmationPanel,
  WarningNotice,
} from "../../components/confirmation-panel";
import { CsvAmountTotals, CsvImport } from "../../components/csv-import";
import { CriterionAmountField } from "../../components/criterion-amount-field";
import { DataTable } from "../../components/data-table";
import { InputTabs } from "../../components/input-tabs";
import { LoadState } from "../../components/load-state";
import { PageLayout } from "../../components/page-layout";
import { ProblemMessage } from "../../components/problem-message";
import { SignInGate } from "../../components/sign-in-gate";
import { FieldList, withUnlistedIdOptions } from "../../components/target-display";
import { useUnsavedChanges } from "../../components/unsaved-changes";
import { formErrorText } from "../../i18n/field-errors";
import { useMessages } from "../../i18n/messages";
import { type PreviewCommit, usePreviewCommit } from "../../query/use-preview-commit";
import { type OwnPointItem, ownProfileQueryOptions } from "../../query/viewer-queries";
import { searchTextOf } from "../../search-params";

export const Route = createFileRoute("/settings/exchange")({
  validateSearch: (search): { source?: string; target?: string } => ({
    source: searchTextOf(search.source),
    target: searchTextOf(search.target),
  }),
  component: ExchangePage,
});

// --------------------------------------------------
// 入力の形と検証

/**
 * 交換のフォームの検証。
 * 金額は1つだけを持ち、入力した欄を指定方法（消費上限か希望最低受取額か）とする。
 * 金額の書式と交換元と同じ交換先の検査は、サーバーと共通の定義とコードを使う。
 * 単位の倍数・交換の可否・残高は、確認でサーバーが検査する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 */
const exchangeFormSchema = v.pipe(
  v.object({
    sourceEvaluationCriterionId: v.pipe(v.string(), v.nonEmpty()),
    targetEvaluationCriterionId: v.pipe(v.string(), v.nonEmpty()),
    basis: v.picklist(["SOURCE_AMOUNT", "TARGET_AMOUNT"]),
    amount: positiveAmountTextSchema,
  }),
  v.forward(
    v.check(
      (form) => form.sourceEvaluationCriterionId !== form.targetEvaluationCriterionId,
      EXCHANGE_SAME_CRITERION_CODE,
    ),
    ["targetEvaluationCriterionId"],
  ),
);

/**
 * 交換のフォームの値。
 */
type ExchangeForm = v.InferOutput<typeof exchangeFormSchema>;

/**
 * 交換の確認・確定の本文の、`validationHash`を除いた項目。
 */
interface ExchangeRequest {
  sourceEvaluationCriterionId: string;
  targetEvaluationCriterionId: string;
  sourceAmount?: string;
  targetAmount?: string;
}

/**
 * フォームの値から、交換の確認の本文を作る。
 * 入力した欄の金額だけを送る。
 */
function exchangeRequestOf({ basis, amount, ...pair }: ExchangeForm): ExchangeRequest {
  return basis === "SOURCE_AMOUNT"
    ? { ...pair, sourceAmount: amount }
    : { ...pair, targetAmount: amount };
}

/**
 * 交換のCSVの列。
 * テンプレートの列の順とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const CSV_COLUMNS = [
  "sourceEvaluationCriterionId",
  "sourceAmount",
  "targetEvaluationCriterionId",
  "targetAmount",
] as const;

/**
 * 交換のCSVの入力例。
 * 1行目は消費上限、2行目は希望最低受取額を指定する。
 */
const CSV_EXAMPLE = [
  CSV_COLUMNS.join(","),
  "criterion_source,3,criterion_target,",
  "criterion_source,,criterion_target,1.1",
].join("\n");

// --------------------------------------------------

/**
 * ポイントの交換の画面。
 * フォームの交換と、CSVでまとめた交換を切り替え、確認してから確定する。
 * 評価軸のプロフィールの交換の導線から、`source`に交換元、`target`に交換先の評価軸のIDを受け取る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 * @see ./exchange.test.tsx
 */
function ExchangePage() {
  const messages = useMessages();
  const search = Route.useSearch();
  return (
    <SignInGate title={messages.pageTitles.exchange}>
      {(user) => (
        <PageLayout title={messages.pageTitles.exchange} width="reading">
          <InputTabs
            userId={user.id}
            csvOperation="exchanges"
            form={<ExchangeFormSection userId={user.id} search={search} />}
            csv={
              <CsvImport<ExchangeCsvPreview>
                userId={user.id}
                operation="exchanges"
                columns={CSV_COLUMNS.map((name) => ({
                  name,
                  description: messages.exchange.csvColumns[name],
                }))}
                example={CSV_EXAMPLE}
                renderSummary={(preview) => (
                  <CsvAmountTotals
                    totals={preview.amountTotals}
                    criterionNames={
                      new Map(
                        preview.rows.flatMap((row) => [
                          [row.source.evaluationCriterionId, row.source.name],
                          [row.target.evaluationCriterionId, row.target.name],
                        ]),
                      )
                    }
                  />
                )}
                renderRows={(preview) => <ExchangeCsvRows preview={preview} />}
              />
            }
          />
        </PageLayout>
      )}
    </SignInGate>
  );
}

/**
 * フォームの交換。
 * 交換元・交換先の候補は、本人がポイントを持つ評価軸とし、URLで受け取った評価軸がなければIDで加える。
 */
function ExchangeFormSection({
  userId,
  search,
}: Readonly<{ userId: string; search: { source?: string; target?: string } }>) {
  const profile = useQuery(ownProfileQueryOptions(userId));
  return (
    <LoadState query={profile}>
      {({ data }) => (
        <ExchangeFormView
          userId={userId}
          items={"items" in data.points ? data.points.items : []}
          search={search}
        />
      )}
    </LoadState>
  );
}

/**
 * 交換のフォームと確認。
 */
function ExchangeFormView({
  userId,
  items,
  search,
}: Readonly<{
  userId: string;
  items: readonly OwnPointItem[];
  search: { source?: string; target?: string };
}>) {
  const messages = useMessages();
  const [completed, setCompleted] = useState<ExchangeResult | null>(null);
  const form = useForm<ExchangeForm>({
    resolver: valibotResolver(exchangeFormSchema),
    defaultValues: {
      sourceEvaluationCriterionId: search.source ?? "",
      targetEvaluationCriterionId: search.target ?? "",
      basis: "SOURCE_AMOUNT",
      amount: "",
    },
  });
  const operation = usePreviewCommit<ExchangeRequest, ExchangePreview, ExchangeResult>({
    userId,
    operationId: "createExchange",
    previewPath: "/me/exchanges/preview",
    commitPath: "/me/exchanges",
    onCompleted: (result) => {
      setCompleted(result);
      form.reset();
    },
  });
  const { isDirty, isSubmitted } = form.formState;
  useUnsavedChanges(isDirty || operation.request !== null, () => {
    form.reset();
    operation.cancel();
  });
  const [sourceId, targetId] = useWatch({
    control: form.control,
    name: ["sourceEvaluationCriterionId", "targetEvaluationCriterionId"],
  });
  const spendableBalance = items.find(
    (item) => item.evaluationCriterionId === sourceId,
  )?.spendableBalance;
  const options = withUnlistedIdOptions(
    items.map((item) => ({ value: item.evaluationCriterionId, label: item.name })),
    [search.source, search.target],
    messages,
  );
  // ボタンで入れた値も、入力欄と同じく、一度送った後は検証し直す。
  const setOptions = { shouldDirty: true, shouldValidate: isSubmitted };

  if (operation.request !== null) {
    return <ExchangeConfirmation operation={operation} />;
  }
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          setCompleted(null);
          operation.start(exchangeRequestOf(values));
        })(event)
      }
    >
      {completed !== null && (
        <CompletionNotice title={messages.exchange.completed}>
          <ExchangeDetails view={completed} />
        </CompletionNotice>
      )}
      {operation.commit.isPending && <Spinner aria-label={messages.loadState.loading} />}
      {operation.commitError !== null && <ProblemMessage error={operation.commitError} />}
      <div className="rounded-3xl border border-border bg-surface">
        <ExchangeSide
          form={form}
          basis="SOURCE_AMOUNT"
          items={items}
          options={options}
          action={
            spendableBalance !== undefined && (
              <button
                type="button"
                className="shrink-0 self-start underline underline-offset-3"
                onClick={() => {
                  form.setValue("basis", "SOURCE_AMOUNT");
                  form.setValue("amount", spendableBalance, setOptions);
                }}
              >
                {messages.exchange.spendAll}
              </button>
            )
          }
        />
        <div className="relative h-px bg-separator">
          <Button
            isIconOnly
            variant="outline"
            aria-label={messages.exchange.swap}
            className="absolute top-1/2 left-1/2 size-8.5 -translate-1/2 rounded-full"
            onPress={() => {
              form.setValue("sourceEvaluationCriterionId", targetId, setOptions);
              form.setValue("targetEvaluationCriterionId", sourceId, setOptions);
            }}
          >
            <ArrowDownUp aria-hidden="true" size={16} />
          </Button>
        </div>
        <ExchangeSide form={form} basis="TARGET_AMOUNT" items={items} options={options} />
      </div>
      <Button type="submit" size="lg" fullWidth isDisabled={operation.commit.isPending}>
        {messages.form.confirm}
      </Button>
    </form>
  );
}

/**
 * 交換元・交換先の欄ごとの、評価軸の項目と文言。
 * 金額の欄は、入力するとその欄の指定方法になる。
 */
const EXCHANGE_SIDES = {
  SOURCE_AMOUNT: {
    criterionName: "sourceEvaluationCriterionId",
    criterionLabel: "source",
    amountLabel: "sourceAmount",
  },
  TARGET_AMOUNT: {
    criterionName: "targetEvaluationCriterionId",
    criterionLabel: "target",
    amountLabel: "targetAmount",
  },
} as const;

/**
 * 交換元または交換先の、評価軸と金額の入力。
 * 金額は両方の欄で1つの値を持ち、指定方法でない側の欄は空で表示する。
 */
function ExchangeSide({
  form,
  basis,
  items,
  options,
  action,
}: Readonly<{
  form: UseFormReturn<ExchangeForm>;
  basis: ExchangeForm["basis"];
  items: readonly OwnPointItem[];
  options: readonly { value: string; label: string }[];
  action?: ReactNode;
}>) {
  const messages = useMessages();
  const { criterionName, criterionLabel, amountLabel } = EXCHANGE_SIDES[basis];
  const criterion = useController({ control: form.control, name: criterionName });
  const amount = useController({ control: form.control, name: "amount" });
  const isTyped = useWatch({ control: form.control, name: "basis" }) === basis;
  return (
    <CriterionAmountField
      criterionLabel={messages.exchange[criterionLabel]}
      criterionField={criterion.field}
      criterionError={formErrorText(criterion.fieldState.error, messages)}
      amountLabel={messages.exchange[amountLabel]}
      amountField={{
        ...amount.field,
        ref: isTyped ? amount.field.ref : undefined,
        value: isTyped ? amount.field.value : "",
        onChange: (value) => {
          form.setValue("basis", basis);
          amount.field.onChange(value);
        },
      }}
      amountError={isTyped ? formErrorText(amount.fieldState.error, messages) : undefined}
      items={items}
      options={options}
      action={action}
    />
  );
}

/**
 * 交換の確認。
 * 交換元・交換先、指定した入力額、実消費額・実受取額・適用倍率・両軸の最小単位・交換後の両残高と、上限指定では上限の未使用額を表示する。
 */
function ExchangeConfirmation({
  operation,
}: Readonly<{
  operation: PreviewCommit<ExchangeRequest, ExchangePreview, ExchangeResult>;
}>) {
  const messages = useMessages();
  const { preview, commit } = operation;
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
      {preview.isError && (
        <ProblemMessage
          error={preview.error}
          fieldLabels={{
            sourceEvaluationCriterionId: messages.exchange.source,
            targetEvaluationCriterionId: messages.exchange.target,
            sourceAmount: messages.exchange.sourceAmount,
            targetAmount: messages.exchange.targetAmount,
          }}
        />
      )}
      {preview.data !== undefined && <ExchangeDetails view={preview.data} />}
      {operation.commitError !== null && <ProblemMessage error={operation.commitError} />}
    </ConfirmationPanel>
  );
}

/**
 * 交換の計算の内容。
 */
function ExchangeDetails({ view }: Readonly<{ view: ExchangePreview | ExchangeResult }>) {
  const messages = useMessages();
  const amount = (value: string | undefined) =>
    value === undefined ? null : formatAmountForDisplay(value);
  return (
    <FieldList
      layout="summary"
      fields={[
        [messages.exchange.source, view.source.name],
        [messages.exchange.target, view.target.name],
        [messages.exchange.sourceAmount, amount(view.sourceAmount)],
        [messages.exchange.targetAmount, amount(view.targetAmount)],
        [messages.exchange.consumedAmount, amount(view.consumedAmount)],
        [messages.exchange.receivedAmount, amount(view.receivedAmount)],
        [messages.exchange.multiplier, view.multiplier],
        [
          messages.exchange.minimumUnit,
          `${view.source.name} ${amount(view.source.minimumUnit)} / ${view.target.name} ${amount(view.target.minimumUnit)}`,
        ],
        [messages.exchange.unusedSourceAmount, amount(view.unusedSourceAmount)],
        [messages.exchange.balanceAfter, balancesAfterOf(view)],
      ]}
    />
  );
}

/**
 * 交換のCSVの行ごとの確認の内容。
 * 交換後の残高は、その行までを確定した後の値とする。
 */
function ExchangeCsvRows({ preview }: Readonly<{ preview: ExchangeCsvPreview }>) {
  const messages = useMessages();
  return (
    <DataTable
      isOneLine
      label={messages.csv.rows}
      columns={[
        { label: messages.csv.row, isNumber: true },
        { label: messages.exchange.source },
        { label: messages.exchange.target },
        { label: messages.exchange.sourceAmount, isNumber: true },
        { label: messages.exchange.targetAmount, isNumber: true },
        { label: messages.exchange.consumedAmount, isNumber: true },
        { label: messages.exchange.receivedAmount, isNumber: true },
        { label: messages.exchange.multiplier, isNumber: true },
        { label: messages.exchange.balanceAfter },
      ]}
      rows={preview.rows.map((row) => ({
        key: row.row,
        cells: [
          row.row,
          row.source.name,
          row.target.name,
          row.sourceAmount !== undefined && <Amount key="source" value={row.sourceAmount} />,
          row.targetAmount !== undefined && <Amount key="target" value={row.targetAmount} />,
          <Amount key="consumed" value={row.consumedAmount} />,
          <Amount key="received" value={row.receivedAmount} />,
          row.multiplier,
          balancesAfterOf(row),
        ],
      }))}
    />
  );
}

/**
 * 交換後の両方の残高を、評価軸の名前を付けて並べる。
 */
function balancesAfterOf({ source, target }: Pick<ExchangePreview, "source" | "target">): string {
  return [source, target]
    .map(({ name, balanceAfter }) => `${name} ${formatAmountForDisplay(balanceAfter)}`)
    .join(" / ");
}
