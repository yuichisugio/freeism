import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button, Label, SearchField, Spinner } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { type Control, useController, useForm } from "react-hook-form";
import type * as v from "valibot";

import type { TransferCsvPreview } from "../../../shared/contracts/csv-import";
import type { SearchBody } from "../../../shared/contracts/search";
import type { TransferPreview, TransferResult } from "../../../shared/contracts/transfer";
import { transferPreviewRequestSchema } from "../../../shared/schemas/transfer";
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
import { TextFormField } from "../../components/form-fields";
import { InputTabs } from "../../components/input-tabs";
import { LoadState } from "../../components/load-state";
import { PageLayout } from "../../components/page-layout";
import { ProblemMessage } from "../../components/problem-message";
import { Row, RowList } from "../../components/row-list";
import { SignInGate } from "../../components/sign-in-gate";
import { FieldList, withUnlistedIdOptions } from "../../components/target-display";
import { TargetMark } from "../../components/target-mark";
import { useUnsavedChanges } from "../../components/unsaved-changes";
import { displayUserName } from "../../i18n/display-names";
import { formErrorText } from "../../i18n/field-errors";
import { formatMessage, useMessages } from "../../i18n/messages";
import { apiQueryOptions } from "../../query/api-query";
import { type PreviewCommit, usePreviewCommit } from "../../query/use-preview-commit";
import { type OwnPointItem, ownProfileQueryOptions } from "../../query/viewer-queries";
import { searchTextOf } from "../../search-params";

export const Route = createFileRoute("/settings/transfer")({
  validateSearch: (search): { criterion?: string } => ({
    criterion: searchTextOf(search.criterion),
  }),
  component: TransferPage,
});

/**
 * 譲渡のフォームの値。
 * 譲渡の確認の本文と同じ形とし、サーバーと共通の定義で検証する。
 */
type TransferForm = v.InferOutput<typeof transferPreviewRequestSchema>;

/**
 * 譲渡のCSVの列。
 * テンプレートの列の順とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const CSV_COLUMNS = ["evaluationCriterionId", "amount", "recipientUserId"] as const;

/**
 * 譲渡のCSVの入力例。
 */
const CSV_EXAMPLE = [
  CSV_COLUMNS.join(","),
  "criterion_id,10,recipient_user_id",
  "criterion_id,2.5,another_user_id",
].join("\n");

/**
 * 譲渡先の検索の件数。
 */
const RECIPIENT_SEARCH_PAGE_SIZE = 5;

// --------------------------------------------------

/**
 * ポイントの譲渡の画面。
 * フォームの譲渡と、CSVでまとめた譲渡を切り替え、確認してから確定する。
 * 評価軸のプロフィールの譲渡の導線から、`criterion`に譲渡する評価軸のIDを受け取る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント譲渡する機能
 * @see ./transfer.test.tsx
 */
function TransferPage() {
  const messages = useMessages();
  const { criterion } = Route.useSearch();
  return (
    <SignInGate title={messages.pageTitles.transfer}>
      {(user) => (
        <PageLayout title={messages.pageTitles.transfer} width="reading">
          <InputTabs
            userId={user.id}
            csvOperation="transfers"
            form={<TransferFormSection userId={user.id} criterion={criterion} />}
            csv={
              <CsvImport<TransferCsvPreview>
                userId={user.id}
                operation="transfers"
                columns={CSV_COLUMNS.map((name) => ({
                  name,
                  description: messages.transfer.csvColumns[name],
                }))}
                example={CSV_EXAMPLE}
                renderSummary={(preview) => (
                  <CsvAmountTotals
                    totals={preview.amountTotals}
                    criterionNames={
                      new Map(
                        preview.rows.map((row) => [
                          row.evaluationCriterion.evaluationCriterionId,
                          row.evaluationCriterion.name,
                        ]),
                      )
                    }
                  />
                )}
                renderRows={(preview) => <TransferCsvRows preview={preview} />}
              />
            }
          />
        </PageLayout>
      )}
    </SignInGate>
  );
}

/**
 * フォームの譲渡。
 * 譲渡する評価軸の候補は、本人がポイントを持つ評価軸とする。
 */
function TransferFormSection({
  userId,
  criterion,
}: Readonly<{ userId: string; criterion?: string }>) {
  const profile = useQuery(ownProfileQueryOptions(userId));
  return (
    <LoadState query={profile}>
      {({ data }) => (
        <TransferFormView
          userId={userId}
          items={"items" in data.points ? data.points.items : []}
          criterion={criterion}
        />
      )}
    </LoadState>
  );
}

/**
 * 譲渡のフォームと確認。
 */
function TransferFormView({
  userId,
  items,
  criterion,
}: Readonly<{ userId: string; items: readonly OwnPointItem[]; criterion?: string }>) {
  const messages = useMessages();
  const [completed, setCompleted] = useState<TransferResult | null>(null);
  const form = useForm<TransferForm>({
    resolver: valibotResolver(transferPreviewRequestSchema),
    defaultValues: { evaluationCriterionId: criterion ?? "", amount: "", recipientUserId: "" },
  });
  const operation = usePreviewCommit<TransferForm, TransferPreview, TransferResult>({
    userId,
    operationId: "createTransfer",
    previewPath: "/me/transfers/preview",
    commitPath: "/me/transfers",
    onCompleted: (result) => {
      setCompleted(result);
      form.reset();
    },
  });
  useUnsavedChanges(form.formState.isDirty || operation.request !== null, () => {
    form.reset();
    operation.cancel();
  });
  const options = withUnlistedIdOptions(
    items.map((item) => ({ value: item.evaluationCriterionId, label: item.name })),
    [criterion],
    messages,
  );

  if (operation.request !== null) {
    return <TransferConfirmation operation={operation} />;
  }
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          setCompleted(null);
          operation.start(values);
        })(event)
      }
    >
      {completed !== null && (
        <CompletionNotice title={messages.transfer.completed}>
          <FieldList
            layout="summary"
            fields={[
              [messages.transfer.recipient, completed.recipientUserId],
              [messages.transfer.amount, formatAmountForDisplay(completed.amount)],
              [messages.transfer.balanceAfter, formatAmountForDisplay(completed.balanceAfter)],
            ]}
          />
        </CompletionNotice>
      )}
      {operation.commit.isPending && <Spinner aria-label={messages.loadState.loading} />}
      {operation.commitError !== null && <ProblemMessage error={operation.commitError} />}
      <div className="divide-y divide-separator rounded-3xl border border-border bg-surface">
        <TransferAmount control={form.control} items={items} options={options} />
        <div className="flex flex-col gap-4 p-4.5">
          <TextFormField
            control={form.control}
            name="recipientUserId"
            label={messages.transfer.recipient}
            description={messages.transfer.recipientDescription}
          />
          <RecipientSearch
            onChoose={(recipientUserId) =>
              form.setValue("recipientUserId", recipientUserId, {
                shouldDirty: true,
                shouldValidate: form.formState.isSubmitted,
              })
            }
          />
        </div>
      </div>
      <Button type="submit" size="lg" fullWidth isDisabled={operation.commit.isPending}>
        {messages.form.confirm}
      </Button>
    </form>
  );
}

/**
 * 譲渡する評価軸と金額の入力。
 */
function TransferAmount({
  control,
  items,
  options,
}: Readonly<{
  control: Control<TransferForm>;
  items: readonly OwnPointItem[];
  options: readonly { value: string; label: string }[];
}>) {
  const messages = useMessages();
  const criterion = useController({ control, name: "evaluationCriterionId" });
  const amount = useController({ control, name: "amount" });
  return (
    <CriterionAmountField
      criterionLabel={messages.transfer.criterion}
      criterionField={criterion.field}
      criterionError={formErrorText(criterion.fieldState.error, messages)}
      amountLabel={messages.transfer.amount}
      amountField={amount.field}
      amountError={formErrorText(amount.fieldState.error, messages)}
      items={items}
      options={options}
    />
  );
}

/**
 * 譲渡先の検索。
 * 公開プロフィールの利用者を検索し、選んだ利用者のユーザーIDを譲渡先に入れる。
 * 検索は、Enterか検索のボタンで検索語を確定したときだけ行う。
 */
function RecipientSearch({ onChoose }: Readonly<{ onChoose: (userId: string) => void }>) {
  const messages = useMessages();
  const [input, setInput] = useState("");
  const [query, setQuery] = useState("");
  const results = useQuery({
    ...apiQueryOptions<SearchBody>({
      path: "/search",
      body: { q: query, types: ["USER"], pageSize: RECIPIENT_SEARCH_PAGE_SIZE },
      access: "session",
    }),
    enabled: query !== "",
  });
  const submit = () => setQuery(input.trim());
  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-end gap-2">
        <SearchField value={input} onChange={setInput} onSubmit={submit} className="min-w-0 flex-1">
          <Label>{messages.transfer.recipientSearch}</Label>
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input />
            <SearchField.ClearButton />
          </SearchField.Group>
        </SearchField>
        <Button variant="outline" onPress={submit}>
          {messages.search.submit}
        </Button>
      </div>
      {query !== "" && (
        <LoadState
          query={results}
          isEmpty={({ data }) => data.length === 0}
          empty={<p className="text-muted">{messages.transfer.recipientSearchEmpty}</p>}
        >
          {({ data }) => (
            <RowList label={messages.transfer.recipientSearch}>
              {data.map((item) => {
                const name = displayUserName(item.name, messages);
                return (
                  <Row
                    key={item.id}
                    mark={<TargetMark type="user" id={item.id} name={name} />}
                    detail={formatMessage(messages.targets.id, { id: item.id })}
                    end={
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={formatMessage(messages.transfer.chooseRecipient, { name })}
                        onPress={() => onChoose(item.id)}
                      >
                        {messages.transfer.choose}
                      </Button>
                    }
                  >
                    <span className="font-semibold">{name}</span>
                  </Row>
                );
              })}
            </RowList>
          )}
        </LoadState>
      )}
    </div>
  );
}

/**
 * 譲渡の確認。
 * 宛先のIDと公開可能な名前、評価軸、譲渡額、送信者の確定後の残高を表示する。
 * 受取人の自動分配・非公開の設定・分配先・残高は表示しない。
 */
function TransferConfirmation({
  operation,
}: Readonly<{
  operation: PreviewCommit<TransferForm, TransferPreview, TransferResult>;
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
            evaluationCriterionId: messages.transfer.criterion,
            amount: messages.transfer.amount,
            recipientUserId: messages.transfer.recipient,
          }}
        />
      )}
      {preview.data !== undefined && (
        <FieldList
          layout="summary"
          fields={[
            [messages.transfer.recipient, preview.data.recipient.userId],
            [
              messages.userProfile.displayName,
              preview.data.recipient.name === null
                ? messages.transfer.recipientNameHidden
                : displayUserName(preview.data.recipient.name, messages),
            ],
            [messages.transfer.criterion, preview.data.evaluationCriterion.name],
            [
              messages.transfer.minimumUnit,
              formatAmountForDisplay(preview.data.evaluationCriterion.minimumUnit),
            ],
            [messages.transfer.amount, formatAmountForDisplay(preview.data.amount)],
            [messages.transfer.balanceAfter, formatAmountForDisplay(preview.data.balanceAfter)],
          ]}
        />
      )}
      {operation.commitError !== null && <ProblemMessage error={operation.commitError} />}
    </ConfirmationPanel>
  );
}

/**
 * 譲渡のCSVの行ごとの確認の内容。
 * 譲渡後の残高は、その行までを確定した後の送信者の残高とする。
 */
function TransferCsvRows({ preview }: Readonly<{ preview: TransferCsvPreview }>) {
  const messages = useMessages();
  return (
    <DataTable
      isOneLine
      label={messages.csv.rows}
      columns={[
        { label: messages.csv.row, isNumber: true },
        { label: messages.transfer.recipient },
        { label: messages.userProfile.displayName },
        { label: messages.transfer.criterion },
        { label: messages.transfer.amount, isNumber: true },
        { label: messages.transfer.balanceAfter, isNumber: true },
      ]}
      rows={preview.rows.map((row) => ({
        key: row.row,
        cells: [
          row.row,
          row.recipient.userId,
          row.recipient.name === null
            ? messages.transfer.recipientNameHidden
            : displayUserName(row.recipient.name, messages),
          row.evaluationCriterion.name,
          <Amount key="amount" value={row.amount} />,
          <Amount key="balanceAfter" value={row.balanceAfter} />,
        ],
      }))}
    />
  );
}
