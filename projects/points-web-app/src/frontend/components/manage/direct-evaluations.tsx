import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button, Spinner } from "@heroui/react";
import { Plus } from "lucide-react";
import { type ReactNode, useState } from "react";
import { type Control, useFieldArray, useForm, useWatch } from "react-hook-form";
import * as v from "valibot";

import type { DirectEvaluationCsvPreview } from "../../../shared/contracts/csv-import";
import type {
  DirectEvaluationPreview,
  DirectEvaluationResult,
} from "../../../shared/contracts/direct-evaluation";
import type { EvaluationCriterionDetail } from "../../../shared/contracts/evaluation-criterion";
import {
  PROVIDER_IDS,
  type ProviderId,
  RECIPIENT_PROFILE_URL_LIMIT,
  type RecipientInput,
} from "../../../shared/contracts/recipient";
import { amountTextSchema } from "../../../shared/schemas/common";
import {
  DIRECT_EVALUATION_ENTRY_LIMIT,
  DIRECT_EVALUATION_MEMO_MAX_LENGTH,
} from "../../../shared/schemas/direct-evaluation";
import { ApiError } from "../../api/api-client";
import { formatMessage, type Messages, useMessages } from "../../i18n/messages";
import {
  type PreviewCommit,
  type StoppedCommit,
  usePreviewCommit,
} from "../../query/use-preview-commit";
import { Amount } from "../amount";
import { CompletionNotice, ConfirmationPanel, WarningNotice } from "../confirmation-panel";
import { CsvAmountTotals, CsvImport } from "../csv-import";
import { DataTable, HiddenCells } from "../data-table";
import { RadioFormField, SelectFormField, TextFormField } from "../form-fields";
import { InputTabs } from "../input-tabs";
import { ProblemMessage } from "../problem-message";
import { useUnsavedChanges } from "../unsaved-changes";
import { Item, ItemList } from "./item-list";
import { ReceiptStatus } from "./receipt-status";
import { recipientTextOf, resolutionTextOf } from "./recipient-text";
import { FieldPair } from "./target-fields";
import { useListFocus } from "./use-list-focus";

/**
 * 評価軸の管理画面の、直接評価の登録のタブ。
 * フォームで1つの評価軸に1〜100件を、CSVで評価軸をまたいで1,000行までを、照合の結果を確認してから登録する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸ポイントの加算減算
 * @see ../../routes/criteria/$evaluationCriterionId/manage-direct-evaluations.test.tsx
 */

// --------------------------------------------------
// 入力の形と検証

/**
 * 宛先の種類。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#宛先の指定
 */
const RECIPIENT_TYPES = ["URL", "ACCOUNTS_USER", "PROVIDER_ACCOUNT", "PROVIDER_USERNAME"] as const;

/**
 * 評価日時の形。
 * `YYYY-MM`・`YYYY-MM-DD`・UTCのRFC 3339とし、暦にある日かはサーバーが検査する。
 */
const EVALUATION_AT_PATTERN =
  /^\d{4}-(?:0[1-9]|1[0-2])(?:-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?Z)?)?$/;

/**
 * 必須の項目が空の誤りのコード。
 */
const REQUIRED_CODE = "REQUIRED";

/**
 * 複数行の入力を、空行と前後の空白を除いた行の一覧にする。
 */
function linesOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

/**
 * 1件の入力の項目。
 * 宛先は種類ごとの入力欄を持ち、選んだ種類の欄だけを送る。
 */
const entryFieldsSchema = v.object({
  recipientType: v.picklist(RECIPIENT_TYPES),
  profileUrls: v.string(),
  accountsOrigin: v.string(),
  accountsUserId: v.string(),
  provider: v.string(),
  providerAccountId: v.string(),
  providerUsername: v.string(),
  amount: amountTextSchema,
  evaluationAt: v.pipe(v.string(), v.regex(EVALUATION_AT_PATTERN, "EVALUATION_AT_INVALID")),
  memo: v.pipe(v.string(), v.normalize("NFC"), v.maxCodePoints(DIRECT_EVALUATION_MEMO_MAX_LENGTH)),
});

/**
 * 1件の入力の項目の型。
 */
type EntryFormFields = v.InferOutput<typeof entryFieldsSchema>;

/**
 * 宛先の種類で使う項目が空でないことを検査する。
 * 誤りは、その項目の入力欄に示す。
 */
function requiredFor(
  types: readonly EntryFormFields["recipientType"][],
  field:
    | "accountsOrigin"
    | "accountsUserId"
    | "provider"
    | "providerAccountId"
    | "providerUsername",
) {
  return v.forward(
    v.check(
      (entry: EntryFormFields) =>
        !types.includes(entry.recipientType) || entry[field].trim() !== "",
      REQUIRED_CODE,
    ),
    [field],
  );
}

/**
 * 入力した宛先を、APIの宛先にする。
 * Providerは選択肢から選ぶため、Provider識別子として扱う。
 */
function recipientOf(entry: EntryFormFields): RecipientInput {
  switch (entry.recipientType) {
    case "URL":
      return { type: "URL", profileUrls: linesOf(entry.profileUrls) };
    case "ACCOUNTS_USER":
      return {
        type: "ACCOUNTS_USER",
        accountsOrigin: entry.accountsOrigin.trim(),
        accountsUserId: entry.accountsUserId.trim(),
      };
    case "PROVIDER_ACCOUNT":
      return {
        type: "PROVIDER_ACCOUNT",
        provider: entry.provider as ProviderId,
        providerAccountId: entry.providerAccountId.trim(),
      };
    case "PROVIDER_USERNAME":
      return {
        type: "PROVIDER_USERNAME",
        provider: entry.provider as ProviderId,
        providerUsername: entry.providerUsername.trim(),
      };
  }
}

/**
 * 1件の入力の検証。
 * 宛先の種類に必要な項目を検査し、確認の本文の1件にする。
 * メモの空欄は送らない。
 */
const entryFormSchema = v.pipe(
  entryFieldsSchema,
  v.forward(
    v.check(
      (entry) => entry.recipientType !== "URL" || linesOf(entry.profileUrls).length > 0,
      REQUIRED_CODE,
    ),
    ["profileUrls"],
  ),
  v.forward(
    v.check(
      (entry) =>
        entry.recipientType !== "URL" ||
        linesOf(entry.profileUrls).length <= RECIPIENT_PROFILE_URL_LIMIT,
      "PROFILE_URL_TOO_MANY",
    ),
    ["profileUrls"],
  ),
  requiredFor(["ACCOUNTS_USER"], "accountsOrigin"),
  requiredFor(["ACCOUNTS_USER"], "accountsUserId"),
  requiredFor(["PROVIDER_ACCOUNT", "PROVIDER_USERNAME"], "provider"),
  requiredFor(["PROVIDER_ACCOUNT"], "providerAccountId"),
  requiredFor(["PROVIDER_USERNAME"], "providerUsername"),
  v.transform((entry) => ({
    recipient: recipientOf(entry),
    amount: entry.amount,
    evaluationAt: entry.evaluationAt,
    ...(entry.memo === "" ? {} : { memo: entry.memo }),
  })),
);

/**
 * 直接評価のフォームの検証。
 */
const directEvaluationFormSchema = v.object({
  entries: v.pipe(
    v.array(entryFormSchema),
    v.minLength(1),
    v.maxLength(DIRECT_EVALUATION_ENTRY_LIMIT),
  ),
});

/**
 * 直接評価のフォームの入力の値。
 */
type DirectEvaluationFormInput = v.InferInput<typeof directEvaluationFormSchema>;

/**
 * 直接評価のフォームの検証した値。
 */
type DirectEvaluationFormValues = v.InferOutput<typeof directEvaluationFormSchema>;

/**
 * 直接評価の確認・登録の本文の、`validationHash`を除いた項目。
 */
type DirectEvaluationRequest = DirectEvaluationFormValues & { evaluationCriterionId: string };

/**
 * 追加した1件の初期値。
 */
const NEW_ENTRY: DirectEvaluationFormInput["entries"][number] = {
  recipientType: "URL",
  profileUrls: "",
  accountsOrigin: "",
  accountsUserId: "",
  provider: "",
  providerAccountId: "",
  providerUsername: "",
  amount: "",
  evaluationAt: "",
  memo: "",
};

/**
 * 直接評価のCSVの列。
 * テンプレートの列の順とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const CSV_COLUMNS = [
  "recipientProfileUrl",
  "recipientAccountsOrigin",
  "recipientAccountsUserId",
  "recipientProvider",
  "recipientProviderAccountId",
  "recipientProviderUsername",
  "evaluationCriterionId",
  "amount",
  "evaluationAt",
  "memo",
] as const;

/**
 * 直接評価のCSVの入力例。
 * URL候補・Accountsの利用者・Providerのユーザー名で宛先を指定する3行とする。
 */
const CSV_EXAMPLE = [
  CSV_COLUMNS.join(","),
  '"https://github.com/octocat,https://gitlab.com/octocat",,,,,,criterion_1,10,2026-11,review',
  ",https://accounts.example.com,user_1,,,,criterion_1,5,2026-11-06,",
  ",,,github,,octocat,criterion_1,-2,2026-11-06T09:00:00Z,correction",
].join("\n");

// --------------------------------------------------

/**
 * 直接評価の登録のタブ。
 * 登録した評価は直さず、差額や打ち消しの評価を新しく登録する運用を案内する。
 */
export function DirectEvaluationsPanel({
  userId,
  criterion,
}: Readonly<{ userId: string; criterion: EvaluationCriterionDetail }>) {
  const messages = useMessages();
  return (
    <>
      <p className="text-muted">{messages.directEvaluations.description}</p>
      <InputTabs
        userId={userId}
        csvOperation="direct-evaluations"
        form={<DirectEvaluationForm userId={userId} criterion={criterion} />}
        csv={
          <CsvImport<DirectEvaluationCsvPreview>
            userId={userId}
            operation="direct-evaluations"
            columns={CSV_COLUMNS.map((name) => ({
              name,
              description: messages.directEvaluations.csvColumns[name],
            }))}
            example={CSV_EXAMPLE}
            renderSummary={(preview) => (
              <CsvAmountTotals
                totals={preview.amountTotals}
                criterionNames={new Map([[criterion.id, criterion.name]])}
              />
            )}
            renderRows={(preview) => <DirectEvaluationCsvRows preview={preview} />}
          />
        }
      />
    </>
  );
}

/**
 * 直接評価の入力の項目の見出し。
 * APIの入力エラーの項目名も、何件目のどの項目かで示す。
 * `offset`は、要求の先頭からフォームの先頭までの件数とし、要求の位置の項目をフォームの番号で示す。
 */
function entryFieldLabels(
  messages: Messages,
  entryCount: number,
  offset = 0,
): Record<string, string> {
  const labels: Record<string, string> = {};
  const fields = messages.directEvaluations.fields;
  for (let index = 0; index < entryCount; index += 1) {
    const label = (template: string) => formatMessage(template, { index: index + 1 });
    const path = `entries.${index + offset}`;
    labels[`${path}.amount`] = label(fields.amount);
    labels[`${path}.evaluationAt`] = label(fields.evaluationAt);
    labels[`${path}.memo`] = label(fields.memo);
    labels[`${path}.recipient`] = label(fields.recipientType);
    labels[`${path}.recipient.profileUrls`] = label(fields.profileUrls);
    labels[`${path}.recipient.accountsOrigin`] = label(fields.accountsOrigin);
    labels[`${path}.recipient.accountsUserId`] = label(fields.accountsUserId);
    labels[`${path}.recipient.provider`] = label(fields.provider);
    labels[`${path}.recipient.providerAccountId`] = label(fields.providerAccountId);
    labels[`${path}.recipient.providerUsername`] = label(fields.providerUsername);
  }
  return labels;
}

/**
 * 一部の件を登録した後の失敗の、登録した最後の件の1から数えた番号。
 * Problem Detailsの`lastCompletedEntry`とし、なければ`null`とする。
 */
function lastCompletedEntryOf(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.problem === null) return null;
  const lastCompletedEntry: unknown = Reflect.get(error.problem, "lastCompletedEntry");
  return typeof lastCompletedEntry === "number" ? lastCompletedEntry : null;
}

/**
 * 宛先の照合を終えられなかった失敗か。
 */
function isMatchingUnavailable(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.code === "DEPENDENCY_UNAVAILABLE" || error.code === "ACCOUNTS_CLIENT_UNAUTHORIZED")
  );
}

/**
 * 直接評価の失敗。
 * 登録済みの件のない照合の失敗では、どの件も登録していないことを添える。
 * 一部の件を登録した後に止めた確定では、フォームに残した件か、入力し直す件を示す。
 * フォームに残りの件を残したときは、項目をフォームの番号で示す。
 */
function DirectEvaluationProblem({
  error,
  entryCount,
  stopped = null,
}: Readonly<{ error: unknown; entryCount: number; stopped?: StoppedCommit | null }>) {
  const messages = useMessages();
  const lastCompletedEntry = lastCompletedEntryOf(error);
  return (
    <ProblemMessage
      error={error}
      fieldLabels={entryFieldLabels(
        messages,
        entryCount,
        stopped?.inputKept === true ? (lastCompletedEntry ?? 0) : 0,
      )}
    >
      {isMatchingUnavailable(error) && lastCompletedEntry === null && (
        <p>{messages.directEvaluations.matchingUnavailable}</p>
      )}
      {stopped !== null && lastCompletedEntry !== null && (
        <p>
          {stopped.inputKept
            ? messages.directEvaluations.stoppedKeptRemaining
            : formatMessage(messages.directEvaluations.stoppedReenter, {
                next: lastCompletedEntry + 1,
              })}
        </p>
      )}
    </ProblemMessage>
  );
}

/**
 * 直接評価のフォームと確認。
 * 確認で照合の結果と受領状態を示し、登録は`Idempotency-Key`を付けて送る。
 * 分配の続きや残りの件があれば、同じキーで自動で再送し、登録した件数を示す。
 */
function DirectEvaluationForm({
  userId,
  criterion,
}: Readonly<{ userId: string; criterion: EvaluationCriterionDetail }>) {
  const messages = useMessages();
  const [completedCount, setCompletedCount] = useState<number | null>(null);
  const form = useForm<DirectEvaluationFormInput, unknown, DirectEvaluationFormValues>({
    resolver: valibotResolver(directEvaluationFormSchema),
    defaultValues: { entries: [NEW_ENTRY] },
  });
  const operation = usePreviewCommit<
    DirectEvaluationRequest,
    DirectEvaluationPreview,
    DirectEvaluationResult
  >({
    userId,
    operationId: "createDirectEvaluation",
    previewPath: "/direct-evaluations/preview",
    commitPath: "/direct-evaluations",
    onCompleted: (result) => {
      setCompletedCount(result.entries.length);
      form.reset();
    },
    onStopped: (error) => {
      // 登録済みの件は要求の先頭から連続し、フォームの件は要求と同じ順のため、先頭から外す。
      // 初期値は保ち、残りの件を未保存の入力として扱う。
      form.reset(
        { entries: form.getValues("entries").slice(lastCompletedEntryOf(error) ?? 0) },
        { keepDefaultValues: true },
      );
    },
  });
  useUnsavedChanges(form.formState.isDirty || operation.request !== null, () => {
    form.reset();
    operation.cancel();
  });

  if (operation.request !== null) {
    return <DirectEvaluationConfirmation operation={operation} />;
  }
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          setCompletedCount(null);
          operation.start({ evaluationCriterionId: criterion.id, ...values });
        })(event)
      }
    >
      {completedCount !== null && (
        <CompletionNotice
          title={formatMessage(messages.directEvaluations.completed, { count: completedCount })}
        />
      )}
      {/* 開き直して自動で再開した登録は、確認を開いていないため入力の上に進み具合を示す。 */}
      {operation.commit.isPending && (
        <output className="flex flex-col gap-1">
          <Spinner aria-label={messages.loadState.loading} />
          <span>{messages.directEvaluations.resuming}</span>
          {operation.commit.progress?.completion === "INCOMPLETE" && (
            <span>
              {formatMessage(messages.directEvaluations.incomplete, {
                count: operation.commit.progress.entries.length,
              })}
            </span>
          )}
        </output>
      )}
      {operation.commitError !== null && (
        <DirectEvaluationProblem
          error={operation.commitError}
          entryCount={DIRECT_EVALUATION_ENTRY_LIMIT}
          stopped={operation.stopped}
        />
      )}
      <EntryFields
        control={form.control}
        submit={
          // 再開した登録が終わるまでは、新しい登録を始めさせない。
          <Button type="submit" isDisabled={operation.commit.isPending}>
            {messages.form.confirm}
          </Button>
        }
      />
    </form>
  );
}

/**
 * 直接評価の各件の入力欄。
 * 宛先は、選んだ種類の入力欄だけを表示する。
 * 末尾に、件の追加と`submit`のボタンを並べる。
 */
function EntryFields({
  control,
  submit,
}: Readonly<{
  control: Control<DirectEvaluationFormInput, unknown, DirectEvaluationFormValues>;
  submit: ReactNode;
}>) {
  const messages = useMessages();
  const { fields, append, remove } = useFieldArray({ control, name: "entries" });
  const entries = useWatch({ control, name: "entries" });
  const { listRef, addButtonRef, afterRemove } = useListFocus();
  const labels = messages.directEvaluations.fields;
  return (
    <>
      <ItemList listRef={listRef}>
        {fields.map((field, index) => {
          const label = (template: string) => formatMessage(template, { index: index + 1 });
          const type = entries[index]?.recipientType ?? "URL";
          return (
            <Item
              key={field.id}
              removeLabel={label(messages.directEvaluations.remove)}
              onRemove={
                fields.length > 1
                  ? () => {
                      afterRemove(index);
                      remove(index);
                    }
                  : undefined
              }
            >
              <RadioFormField
                control={control}
                name={`entries.${index}.recipientType`}
                label={label(labels.recipientType)}
                options={RECIPIENT_TYPES.map((value) => ({
                  value,
                  label: messages.directEvaluations.recipientTypes[value],
                }))}
              />
              {type === "URL" && (
                <TextFormField
                  control={control}
                  name={`entries.${index}.profileUrls`}
                  label={label(labels.profileUrls)}
                  description={messages.directEvaluations.profileUrlsDescription}
                  multiline
                />
              )}
              {type === "ACCOUNTS_USER" && (
                <FieldPair>
                  <TextFormField
                    control={control}
                    name={`entries.${index}.accountsOrigin`}
                    label={label(labels.accountsOrigin)}
                  />
                  <TextFormField
                    control={control}
                    name={`entries.${index}.accountsUserId`}
                    label={label(labels.accountsUserId)}
                  />
                </FieldPair>
              )}
              {(type === "PROVIDER_ACCOUNT" || type === "PROVIDER_USERNAME") && (
                <FieldPair>
                  <SelectFormField
                    control={control}
                    name={`entries.${index}.provider`}
                    label={label(labels.provider)}
                    options={PROVIDER_IDS.map((provider) => ({ value: provider, label: provider }))}
                  />
                  {type === "PROVIDER_ACCOUNT" ? (
                    <TextFormField
                      control={control}
                      name={`entries.${index}.providerAccountId`}
                      label={label(labels.providerAccountId)}
                    />
                  ) : (
                    <TextFormField
                      control={control}
                      name={`entries.${index}.providerUsername`}
                      label={label(labels.providerUsername)}
                    />
                  )}
                </FieldPair>
              )}
              <div className="grid gap-4 lg:grid-cols-3">
                <TextFormField
                  control={control}
                  name={`entries.${index}.amount`}
                  label={label(labels.amount)}
                  description={messages.directEvaluations.amountDescription}
                  inputMode="decimal"
                />
                <TextFormField
                  control={control}
                  name={`entries.${index}.evaluationAt`}
                  label={label(labels.evaluationAt)}
                  description={messages.directEvaluations.evaluationAtDescription}
                />
                <TextFormField
                  control={control}
                  name={`entries.${index}.memo`}
                  label={label(labels.memo)}
                />
              </div>
            </Item>
          );
        })}
      </ItemList>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          ref={addButtonRef}
          variant="ghost"
          isDisabled={fields.length >= DIRECT_EVALUATION_ENTRY_LIMIT}
          onPress={() => append(NEW_ENTRY)}
        >
          <Plus aria-hidden="true" />
          {messages.directEvaluations.addEntry}
        </Button>
        {submit}
      </div>
    </>
  );
}

/**
 * 直接評価の確認。
 * 各件の宛先・照合の結果・受領状態・評価額・評価対象月・評価日時と、未完了の進み具合を表示する。
 */
function DirectEvaluationConfirmation({
  operation,
}: Readonly<{
  operation: PreviewCommit<
    DirectEvaluationRequest,
    DirectEvaluationPreview,
    DirectEvaluationResult
  >;
}>) {
  const messages = useMessages();
  const { preview, commit, request } = operation;
  const entryCount = request?.entries.length ?? 0;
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
      {preview.isError && <DirectEvaluationProblem error={preview.error} entryCount={entryCount} />}
      {preview.data !== undefined && request !== null && (
        <DataTable
          label={messages.directEvaluations.entries}
          columns={[
            { label: messages.directEvaluations.entry, isNumber: true, isWideOnly: true },
            { label: messages.directEvaluations.recipient },
            { label: messages.directEvaluations.resolution, isWideOnly: true },
            { label: messages.directEvaluations.receipt, isWideOnly: true },
            { label: messages.directEvaluations.amount, isNumber: true },
            { label: messages.directEvaluations.evaluationMonth, isWideOnly: true },
            { label: messages.directEvaluations.evaluationAt, isWideOnly: true },
          ]}
          rows={preview.data.entries.map((entry, index) => ({
            // 確認の件は、要求の件と同じ順に並ぶ。
            key: index,
            cells: [
              index + 1,
              <span key="recipient" className="block min-w-32 wrap-anywhere">
                {request.entries[index] !== undefined &&
                  recipientTextOf(request.entries[index].recipient)}
              </span>,
              resolutionTextOf(entry.recipientResolution, messages),
              <ReceiptStatus key="receipt" status={entry.receiptStatus} />,
              <Amount key="amount" value={entry.amount} />,
              entry.evaluationMonth,
              <span key="evaluationAt" className="whitespace-nowrap">
                {entry.evaluationAt}
              </span>,
            ],
            narrowDetail: (
              <HiddenCells
                cells={[
                  { label: messages.directEvaluations.entry, value: index + 1 },
                  {
                    label: messages.directEvaluations.resolution,
                    value: resolutionTextOf(entry.recipientResolution, messages),
                  },
                  {
                    label: messages.directEvaluations.receipt,
                    value: <ReceiptStatus status={entry.receiptStatus} />,
                  },
                  {
                    label: messages.directEvaluations.evaluationMonth,
                    value: entry.evaluationMonth,
                  },
                  { label: messages.directEvaluations.evaluationAt, value: entry.evaluationAt },
                ]}
              />
            ),
          }))}
        />
      )}
      {commit.isPending && commit.progress?.completion === "INCOMPLETE" && (
        <output className="block">
          {formatMessage(messages.directEvaluations.incomplete, {
            count: commit.progress.entries.length,
          })}
        </output>
      )}
      {commit.retryWaitSeconds !== null && (
        <output className="block">
          {formatMessage(messages.csv.waitingRetry, { seconds: commit.retryWaitSeconds })}
        </output>
      )}
      {operation.commitError !== null && (
        <DirectEvaluationProblem error={operation.commitError} entryCount={entryCount} />
      )}
    </ConfirmationPanel>
  );
}

/**
 * 直接評価のCSVの行ごとの確認の内容。
 */
function DirectEvaluationCsvRows({ preview }: Readonly<{ preview: DirectEvaluationCsvPreview }>) {
  const messages = useMessages();
  return (
    <DataTable
      label={messages.csv.rows}
      columns={[
        { label: messages.csv.row, isNumber: true },
        { label: messages.targets.criterionId },
        { label: messages.directEvaluations.resolution },
        { label: messages.directEvaluations.receipt },
        { label: messages.directEvaluations.amount, isNumber: true },
        { label: messages.directEvaluations.evaluationMonth },
        { label: messages.directEvaluations.evaluationAt },
      ]}
      rows={preview.rows.map((row) => ({
        key: row.row,
        cells: [
          row.row,
          row.evaluationCriterionId,
          resolutionTextOf(row.recipientResolution, messages),
          <ReceiptStatus key="receipt" status={row.receiptStatus} />,
          <Amount key="amount" value={row.amount} />,
          row.evaluationMonth,
          row.evaluationAt,
        ],
      }))}
      isOneLine
    />
  );
}
