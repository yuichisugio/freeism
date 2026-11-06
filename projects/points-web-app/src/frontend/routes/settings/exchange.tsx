import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button, Spinner } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import * as v from "valibot";

import type { ExchangeCsvPreview } from "../../../shared/contracts/csv-import";
import type { ExchangePreview, ExchangeResult } from "../../../shared/contracts/exchange";
import { positiveAmountTextSchema } from "../../../shared/schemas/common";
import { EXCHANGE_SAME_CRITERION_CODE } from "../../../shared/schemas/exchange";
import { formatAmountForDisplay } from "../../../shared/utils/amount-display";
import {
  CompletionNotice,
  ConfirmationPanel,
  WarningNotice,
} from "../../components/confirmation-panel";
import { RadioFormField, SelectFormField, TextFormField } from "../../components/form-fields";
import { CsvAmountTotals, CsvImport } from "../../components/csv-import";
import { LoadState } from "../../components/load-state";
import { ProblemMessage } from "../../components/problem-message";
import { SettingsLayout } from "../../components/settings-layout";
import { FieldList, ProfileSection, withUnlistedIdOptions } from "../../components/target-display";
import { useUnsavedChanges } from "../../components/unsaved-changes";
import { formatMessage, useMessages } from "../../i18n/messages";
import { usePreviewCommit } from "../../query/use-preview-commit";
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
 * 金額の指定方法（消費上限か希望最低受取額か）を選び、選んだ方の金額だけを入れる。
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
 * 選んだ指定方法の金額だけを送る。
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
 * フォームの交換と、CSVでまとめた交換を、確認してから確定する。
 * 評価軸のプロフィールの交換の導線から、`source`に交換元、`target`に交換先の評価軸のIDを受け取る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 * @see ./exchange.test.tsx
 */
function ExchangePage() {
  const messages = useMessages();
  const search = Route.useSearch();
  return (
    <SettingsLayout title={messages.pageTitles.exchange}>
      {(user) => (
        <>
          <ExchangeFormSection userId={user.id} search={search} />
          <ProfileSection title={messages.exchange.csvTitle}>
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
          </ProfileSection>
        </>
      )}
    </SettingsLayout>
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
  const messages = useMessages();
  const profile = useQuery(ownProfileQueryOptions(userId));
  return (
    <ProfileSection title={messages.exchange.formTitle}>
      <LoadState query={profile}>
        {({ data }) => (
          <ExchangeFormView
            userId={userId}
            items={"items" in data.points ? data.points.items : []}
            search={search}
          />
        )}
      </LoadState>
    </ProfileSection>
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
  useUnsavedChanges(form.formState.isDirty || operation.request !== null, () => {
    form.reset();
    operation.cancel();
  });
  const [sourceId, basis] = useWatch({
    control: form.control,
    name: ["sourceEvaluationCriterionId", "basis"],
  });
  const source = items.find((item) => item.evaluationCriterionId === sourceId);
  const options = withUnlistedIdOptions(
    items.map((item) => ({ value: item.evaluationCriterionId, label: item.name })),
    [search.source, search.target],
    messages,
  );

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
      <SelectFormField
        control={form.control}
        name="sourceEvaluationCriterionId"
        label={messages.exchange.source}
        options={options}
        description={
          source?.balance === undefined
            ? undefined
            : formatMessage(messages.exchange.balanceHint, {
                balance: formatAmountForDisplay(source.balance),
                spendable: formatAmountForDisplay(source.spendableBalance ?? "0"),
                unit: formatAmountForDisplay(source.minimumUnit),
              })
        }
      />
      <SelectFormField
        control={form.control}
        name="targetEvaluationCriterionId"
        label={messages.exchange.target}
        options={options}
      />
      <RadioFormField
        control={form.control}
        name="basis"
        label={messages.exchange.basis}
        options={(["SOURCE_AMOUNT", "TARGET_AMOUNT"] as const).map((value) => ({
          value,
          label: messages.exchange.bases[value],
        }))}
      />
      <TextFormField
        control={form.control}
        name="amount"
        label={
          basis === "SOURCE_AMOUNT"
            ? messages.exchange.sourceAmount
            : messages.exchange.targetAmount
        }
        inputMode="decimal"
      />
      <div>
        <Button type="submit" isDisabled={operation.commit.isPending}>
          {messages.form.confirm}
        </Button>
      </div>
    </form>
  );
}

/**
 * 交換の確認。
 * 交換元・交換先、指定した入力額、実消費額・実受取額・適用倍率・両軸の最小単位・交換後の両残高と、上限指定では上限の未使用額を表示する。
 */
function ExchangeConfirmation({
  operation,
}: Readonly<{
  operation: ReturnType<typeof usePreviewCommit<ExchangeRequest, ExchangePreview, ExchangeResult>>;
}>) {
  const messages = useMessages();
  const { preview, commit } = operation;
  return (
    <ConfirmationPanel
      actions={
        <>
          <Button variant="secondary" isDisabled={commit.isPending} onPress={operation.cancel}>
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
        [
          messages.exchange.balanceAfter,
          `${view.source.name} ${amount(view.source.balanceAfter)} / ${view.target.name} ${amount(view.target.balanceAfter)}`,
        ],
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
  const amount = (value: string | undefined) =>
    value === undefined ? "" : formatAmountForDisplay(value);
  return (
    <table className="w-full text-left text-sm">
      <thead>
        <tr>
          <th scope="col">{messages.csv.row}</th>
          <th scope="col">{messages.exchange.source}</th>
          <th scope="col">{messages.exchange.target}</th>
          <th scope="col">{messages.exchange.sourceAmount}</th>
          <th scope="col">{messages.exchange.targetAmount}</th>
          <th scope="col">{messages.exchange.consumedAmount}</th>
          <th scope="col">{messages.exchange.receivedAmount}</th>
          <th scope="col">{messages.exchange.multiplier}</th>
          <th scope="col">{messages.exchange.balanceAfter}</th>
        </tr>
      </thead>
      <tbody>
        {preview.rows.map((row) => (
          <tr key={row.row}>
            <td>{row.row}</td>
            <td>{row.source.name}</td>
            <td>{row.target.name}</td>
            <td>{amount(row.sourceAmount)}</td>
            <td>{amount(row.targetAmount)}</td>
            <td>{amount(row.consumedAmount)}</td>
            <td>{amount(row.receivedAmount)}</td>
            <td>{row.multiplier}</td>
            <td>{`${amount(row.source.balanceAfter)} / ${amount(row.target.balanceAfter)}`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
