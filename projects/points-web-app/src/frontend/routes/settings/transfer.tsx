import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button, Label, SearchField, Spinner } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import type * as v from "valibot";

import type { TransferCsvPreview } from "../../../shared/contracts/csv-import";
import type { SearchBody } from "../../../shared/contracts/search";
import type { TransferPreview, TransferResult } from "../../../shared/contracts/transfer";
import { transferPreviewRequestSchema } from "../../../shared/schemas/transfer";
import { formatAmountForDisplay } from "../../../shared/utils/amount-display";
import {
  CompletionNotice,
  ConfirmationPanel,
  WarningNotice,
} from "../../components/confirmation-panel";
import { SelectFormField, TextFormField } from "../../components/form-fields";
import { CsvAmountTotals, CsvImport } from "../../components/csv-import";
import { LoadState } from "../../components/load-state";
import { ProblemMessage } from "../../components/problem-message";
import { SettingsLayout } from "../../components/settings-layout";
import { FieldList, ProfileSection, withUnlistedIdOptions } from "../../components/target-display";
import { useUnsavedChanges } from "../../components/unsaved-changes";
import { displayUserName } from "../../i18n/display-names";
import { formatMessage, useMessages } from "../../i18n/messages";
import { apiQueryOptions } from "../../query/api-query";
import { usePreviewCommit } from "../../query/use-preview-commit";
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
 * フォームの譲渡と、CSVでまとめた譲渡を、確認してから確定する。
 * 評価軸のプロフィールの譲渡の導線から、`criterion`に譲渡する評価軸のIDを受け取る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント譲渡する機能
 * @see ./transfer.test.tsx
 */
function TransferPage() {
  const messages = useMessages();
  const { criterion } = Route.useSearch();
  return (
    <SettingsLayout title={messages.pageTitles.transfer}>
      {(user) => (
        <>
          <TransferFormSection userId={user.id} criterion={criterion} />
          <ProfileSection title={messages.transfer.csvTitle}>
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
          </ProfileSection>
        </>
      )}
    </SettingsLayout>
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
  const messages = useMessages();
  const profile = useQuery(ownProfileQueryOptions(userId));
  return (
    <ProfileSection title={messages.transfer.formTitle}>
      <LoadState query={profile}>
        {({ data }) => (
          <TransferFormView
            userId={userId}
            items={"items" in data.points ? data.points.items : []}
            criterion={criterion}
          />
        )}
      </LoadState>
    </ProfileSection>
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
  const criterionId = useWatch({ control: form.control, name: "evaluationCriterionId" });
  const selected = items.find((item) => item.evaluationCriterionId === criterionId);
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
      <SelectFormField
        control={form.control}
        name="evaluationCriterionId"
        label={messages.transfer.criterion}
        options={options}
        description={
          selected?.balance === undefined
            ? undefined
            : formatMessage(messages.exchange.balanceHint, {
                balance: formatAmountForDisplay(selected.balance),
                spendable: formatAmountForDisplay(selected.spendableBalance ?? "0"),
                unit: formatAmountForDisplay(selected.minimumUnit),
              })
        }
      />
      <TextFormField
        control={form.control}
        name="amount"
        label={messages.transfer.amount}
        inputMode="decimal"
      />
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
      <div>
        <Button type="submit" isDisabled={operation.commit.isPending}>
          {messages.form.confirm}
        </Button>
      </div>
    </form>
  );
}

/**
 * 譲渡先の検索。
 * 公開プロフィールの利用者を検索し、選んだ利用者のユーザーIDを譲渡先に入れる。
 * 検索は、検索語を確定したときだけ行う。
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
  return (
    <div className="flex flex-col gap-2">
      <SearchField
        value={input}
        onChange={setInput}
        onSubmit={() => setQuery(input.trim())}
        className="w-full sm:w-80"
      >
        <Label>{messages.transfer.recipientSearch}</Label>
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input />
          <SearchField.ClearButton />
        </SearchField.Group>
      </SearchField>
      {query !== "" && (
        <LoadState
          query={results}
          isEmpty={({ data }) => data.length === 0}
          empty={<p className="text-sm">{messages.transfer.recipientSearchEmpty}</p>}
        >
          {({ data }) => (
            <ul className="flex flex-col gap-1">
              {data.map((item) => {
                const name = displayUserName(item.name, messages);
                return (
                  <li key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
                    <span>{name}</span>
                    <span className="text-xs text-muted">
                      {formatMessage(messages.targets.id, { id: item.id })}
                    </span>
                    <Button size="sm" variant="secondary" onPress={() => onChoose(item.id)}>
                      {formatMessage(messages.transfer.chooseRecipient, { name })}
                    </Button>
                  </li>
                );
              })}
            </ul>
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
  operation: ReturnType<typeof usePreviewCommit<TransferForm, TransferPreview, TransferResult>>;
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
            evaluationCriterionId: messages.transfer.criterion,
            amount: messages.transfer.amount,
            recipientUserId: messages.transfer.recipient,
          }}
        />
      )}
      {preview.data !== undefined && (
        <FieldList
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
    <table className="w-full text-left text-sm">
      <thead>
        <tr>
          <th scope="col">{messages.csv.row}</th>
          <th scope="col">{messages.transfer.recipient}</th>
          <th scope="col">{messages.userProfile.displayName}</th>
          <th scope="col">{messages.transfer.criterion}</th>
          <th scope="col">{messages.transfer.amount}</th>
          <th scope="col">{messages.transfer.balanceAfter}</th>
        </tr>
      </thead>
      <tbody>
        {preview.rows.map((row) => (
          <tr key={row.row}>
            <td>{row.row}</td>
            <td>{row.recipient.userId}</td>
            <td>
              {row.recipient.name === null
                ? messages.transfer.recipientNameHidden
                : displayUserName(row.recipient.name, messages)}
            </td>
            <td>{row.evaluationCriterion.name}</td>
            <td>{formatAmountForDisplay(row.amount)}</td>
            <td>{formatAmountForDisplay(row.balanceAfter)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
