import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { type Control, useFieldArray, useForm } from "react-hook-form";
import * as v from "valibot";

import type { ExchangeRateCsvPreview } from "../../../shared/contracts/csv-import";
import type { EvaluationCriterionDetail } from "../../../shared/contracts/evaluation-criterion";
import type { ExchangeRate, ExchangeRatesBody } from "../../../shared/contracts/exchange-rates";
import { idSchema, positiveAmountTextSchema } from "../../../shared/schemas/common";
import { requestApi } from "../../api/api-client";
import { formatMessage, type Messages, useMessages } from "../../i18n/messages";
import { API_QUERY_KEY_ROOT, apiQueryOptions } from "../../query/api-query";
import { CompletionNotice, ConfirmationPanel } from "../confirmation-panel";
import { CsvChangeSummary, CsvImport } from "../csv-import";
import { RadioFormField, SwitchFormField, TextFormField } from "../form-fields";
import { LoadState } from "../load-state";
import { PageNavigation } from "../page-navigation";
import { ProblemMessage } from "../problem-message";
import { ProfileSection } from "../target-display";
import { useUnsavedChanges } from "../unsaved-changes";
import { useListFocus } from "./use-list-focus";

/**
 * 評価軸の管理画面の、交換倍率のタブ。
 * この評価軸が交換元・交換先になる倍率を20件ずつ表示し、変更・追加・削除を確認してからまとめて確定する。
 * 倍率と状態を変えられるのは交換先の管理者（`editable`）とし、交換元の管理者は削除だけを選べる。
 * 確認は取得した今の値と入力から画面で組み立て、確定は全件を1つの処理で送る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#交換する仕組みの係数を設定
 * @see ../../routes/criteria/$evaluationCriterionId/manage-exchange-rates.test.tsx
 */

// --------------------------------------------------
// 入力の形と検証

/**
 * 評価軸の管理画面の経路。
 * 交換倍率の一覧のページを、管理画面のURLのクエリで持つ。
 */
const manageRoute = getRouteApi("/criteria/$evaluationCriterionId/manage");

/**
 * 交換倍率の有効・無効。
 */
const RATE_STATUSES = ["ACTIVE", "DISABLED"] as const;

/**
 * 追加する交換倍率の向き。
 * `TO_THIS`はほかの評価軸からこの評価軸へ、`FROM_THIS`はこの評価軸からほかの評価軸への交換とする。
 */
const DIRECTIONS = ["TO_THIS", "FROM_THIS"] as const;

/**
 * 交換倍率の変更のフォームの検証。
 * `rows`は一覧の各倍率の入力、`additions`は新しい方向の入力とする。
 */
const exchangeRateFormSchema = v.object({
  rows: v.array(
    v.object({
      multiplier: positiveAmountTextSchema,
      status: v.picklist(RATE_STATUSES),
      remove: v.boolean(),
    }),
  ),
  additions: v.array(
    v.object({
      direction: v.picklist(DIRECTIONS),
      otherId: idSchema,
      multiplier: positiveAmountTextSchema,
      status: v.picklist(RATE_STATUSES),
    }),
  ),
});

/**
 * 交換倍率の変更のフォームの値。
 */
type ExchangeRateFormValues = v.InferOutput<typeof exchangeRateFormSchema>;

/**
 * 交換倍率のまとめての設定の要素。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1exchange-rates
 */
type ExchangeRateItem =
  | {
      operation: "SAVE";
      sourceEvaluationCriterionId: string;
      targetEvaluationCriterionId: string;
      multiplier: string;
      status: (typeof RATE_STATUSES)[number];
      expectedVersion: number | null;
    }
  | {
      operation: "DELETE";
      sourceEvaluationCriterionId: string;
      targetEvaluationCriterionId: string;
      expectedVersion: number;
    };

/**
 * 確認に示す1件の変更。
 * `action`は、作成・更新・無効化・再有効化・削除の区別とする。
 */
interface ExchangeRateChange {
  action: "CREATE" | "UPDATE" | "DISABLE" | "ENABLE" | "DELETE";
  pair: string;
  before: { multiplier: string; status: (typeof RATE_STATUSES)[number] } | null;
  item: ExchangeRateItem;
}

/**
 * 評価軸の名前とIDの表示。
 */
function criterionTextOf(
  { evaluationCriterionId, name }: ExchangeRate["source"],
  messages: Messages,
): string {
  return formatMessage(messages.common.nameWithId, { name, id: evaluationCriterionId });
}

/**
 * 一覧の倍率の、名前で示す方向。
 * 入力欄の見出しに使う。
 */
function pairLabelOf(rate: ExchangeRate): string {
  return `${rate.source.name}→${rate.target.name}`;
}

/**
 * まとめて送った要素の項目の見出し。
 * APIの入力エラーの項目名を、確認の何件目のどの項目かで示す。
 */
function itemFieldLabels(messages: Messages, itemCount: number): Record<string, string> {
  const labels: Record<string, string> = {};
  const fields = messages.exchangeRateSettings.items;
  for (let index = 0; index < itemCount; index += 1) {
    const label = (template: string) => formatMessage(template, { index: index + 1 });
    labels[`items.${index}`] = label(fields.item);
    labels[`items.${index}.targetEvaluationCriterionId`] = label(
      fields.targetEvaluationCriterionId,
    );
    labels[`items.${index}.multiplier`] = label(fields.multiplier);
  }
  return labels;
}

/**
 * フォームの値と今の倍率から、確認に示す変更を作る。
 * 削除を選んだ倍率は削除、倍率か状態を変えた編集できる倍率は保存とし、新しい方向は作成とする。
 */
function changesOf(
  rates: readonly ExchangeRate[],
  form: ExchangeRateFormValues,
  criterion: EvaluationCriterionDetail,
  messages: Messages,
): ExchangeRateChange[] {
  const existing = rates.flatMap((rate, index): ExchangeRateChange[] => {
    const row = form.rows[index]!;
    const pair = `${criterionTextOf(rate.source, messages)} → ${criterionTextOf(rate.target, messages)}`;
    const before = { multiplier: rate.multiplier, status: rate.status };
    const ids = {
      sourceEvaluationCriterionId: rate.source.evaluationCriterionId,
      targetEvaluationCriterionId: rate.target.evaluationCriterionId,
    };
    if (row.remove) {
      return [
        {
          action: "DELETE",
          pair,
          before,
          item: { operation: "DELETE", ...ids, expectedVersion: rate.version },
        },
      ];
    }
    if (!rate.editable || (row.multiplier === rate.multiplier && row.status === rate.status)) {
      return [];
    }
    return [
      {
        action:
          row.status === rate.status ? "UPDATE" : row.status === "DISABLED" ? "DISABLE" : "ENABLE",
        pair,
        before,
        item: {
          operation: "SAVE",
          ...ids,
          multiplier: row.multiplier,
          status: row.status,
          expectedVersion: rate.version,
        },
      },
    ];
  });
  // 追加の相手の評価軸は、入力したIDで示す。
  const self = criterionTextOf(
    { evaluationCriterionId: criterion.id, name: criterion.name },
    messages,
  );
  const added = form.additions.map((addition): ExchangeRateChange => {
    const [source, target] =
      addition.direction === "TO_THIS"
        ? [addition.otherId, criterion.id]
        : [criterion.id, addition.otherId];
    return {
      action: "CREATE",
      pair:
        addition.direction === "TO_THIS"
          ? `${addition.otherId} → ${self}`
          : `${self} → ${addition.otherId}`,
      before: null,
      item: {
        operation: "SAVE",
        sourceEvaluationCriterionId: source,
        targetEvaluationCriterionId: target,
        multiplier: addition.multiplier,
        status: addition.status,
        expectedVersion: null,
      },
    };
  });
  return [...existing, ...added];
}

/**
 * 変更の倍率と状態の文。
 */
function rateTextOf(
  rate: { multiplier: string; status: (typeof RATE_STATUSES)[number] },
  messages: Messages,
): string {
  return [
    formatMessage(messages.exchangeRates.multiplier, { multiplier: rate.multiplier }),
    messages.exchangeRates.statuses[rate.status],
  ].join(messages.common.listSeparator);
}

/**
 * 交換倍率のCSVの列。
 * テンプレートの列の順とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#操作ごとの列と指定方法
 */
const CSV_COLUMNS = [
  "operation",
  "sourceEvaluationCriterionId",
  "targetEvaluationCriterionId",
  "multiplier",
  "status",
  "expectedVersion",
] as const;

/**
 * 交換倍率のCSVの入力例。
 * 作成・倍率を保った無効化・削除の3行とする。
 */
const CSV_EXAMPLE = [
  CSV_COLUMNS.join(","),
  "SAVE,criterion_2,criterion_1,0.35,ACTIVE,",
  "SAVE,criterion_3,criterion_1,,DISABLED,2",
  "DELETE,criterion_1,criterion_4,,,1",
].join("\n");

// --------------------------------------------------

/**
 * 交換倍率のタブ。
 */
export function ExchangeRateSettingsPanel({
  userId,
  criterion,
}: Readonly<{ userId: string; criterion: EvaluationCriterionDetail }>) {
  const messages = useMessages();
  const { page = 1 } = manageRoute.useSearch();
  const navigate = manageRoute.useNavigate();
  const [isSaved, setIsSaved] = useState(false);
  const rates = useQuery(
    apiQueryOptions<ExchangeRatesBody>({
      path: `/evaluation-criteria/${encodeURIComponent(criterion.id)}/exchange-rates`,
      body: { page },
      access: "session",
      keepPreviousPage: true,
    }),
  );
  return (
    <>
      <p className="text-sm">{messages.exchangeRateSettings.description}</p>
      <ProfileSection title={messages.exchangeRateSettings.formTitle}>
        {isSaved && <CompletionNotice title={messages.exchangeRateSettings.saved} />}
        <LoadState query={rates}>
          {({ data, meta }) => (
            <>
              <ExchangeRateForm
                // 確定や別のページで一覧が変わったら、今の値でフォームを作り直す。
                key={JSON.stringify(data.map((rate) => [rate.source, rate.target, rate.version]))}
                rates={data}
                criterion={criterion}
                onSaving={() => setIsSaved(false)}
                onSaved={() => setIsSaved(true)}
              />
              <PageNavigation
                meta={meta}
                onChange={(next) =>
                  void navigate({
                    search: (previous) => ({ ...previous, page: next === 1 ? undefined : next }),
                    resetScroll: false,
                  })
                }
              />
            </>
          )}
        </LoadState>
      </ProfileSection>
      <ProfileSection title={messages.exchangeRateSettings.csvTitle}>
        <CsvImport<ExchangeRateCsvPreview>
          userId={userId}
          operation="exchange-rates"
          columns={CSV_COLUMNS.map((name) => ({
            name,
            description: messages.exchangeRateSettings.csvColumns[name],
          }))}
          example={CSV_EXAMPLE}
          renderSummary={(preview) => <CsvChangeSummary summary={preview.summary} />}
          renderRows={(preview) => <ExchangeRateCsvRows preview={preview} />}
        />
      </ProfileSection>
    </>
  );
}

/**
 * 交換倍率の変更・追加・削除のフォームと確認。
 */
function ExchangeRateForm({
  rates,
  criterion,
  onSaving,
  onSaved,
}: Readonly<{
  rates: readonly ExchangeRate[];
  criterion: EvaluationCriterionDetail;
  onSaving: () => void;
  onSaved: () => void;
}>) {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const [changes, setChanges] = useState<ExchangeRateChange[] | null>(null);
  const [hasNoChanges, setHasNoChanges] = useState(false);
  const form = useForm<ExchangeRateFormValues>({
    resolver: valibotResolver(exchangeRateFormSchema),
    defaultValues: {
      rows: rates.map((rate) => ({
        multiplier: rate.multiplier,
        status: rate.status,
        remove: false,
      })),
      additions: [],
    },
  });
  const update = useMutation({
    mutationFn: (items: ExchangeRateItem[]) =>
      requestApi("/exchange-rates", { method: "PATCH", body: { items } }),
    onSuccess: () => {
      setChanges(null);
      form.reset();
      onSaved();
    },
    // 競合などの失敗の後も、今の倍率と`version`を取得し直す。
    onSettled: () => queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT }),
  });
  useUnsavedChanges(form.formState.isDirty || changes !== null, () => {
    form.reset();
    setChanges(null);
  });

  if (changes !== null) {
    return (
      <ConfirmationPanel
        actions={
          <>
            <Button
              variant="secondary"
              isDisabled={update.isPending}
              onPress={() => {
                update.reset();
                setChanges(null);
              }}
            >
              {messages.form.edit}
            </Button>
            <Button
              isPending={update.isPending}
              onPress={() => update.mutate(changes.map((change) => change.item))}
            >
              {messages.form.commit}
            </Button>
          </>
        }
      >
        <ol className="flex flex-col gap-1 text-sm">
          {changes.map((change, index) => (
            // 同じ方向を重ねて追加した誤りもサーバーで示すため、並び順で区別する。
            // oxlint-disable-next-line react/no-array-index-key
            <li key={index}>
              {`${index + 1}. ${formatMessage(messages.common.labeledValue, {
                label: messages.exchangeRateSettings.actions[change.action],
                value: change.pair,
              })}`}
              {change.before !== null && (
                <span className="block pl-4">
                  {`${messages.manage.before}${rateTextOf(change.before, messages)}`}
                </span>
              )}
              {change.item.operation === "SAVE" && (
                <span className="block pl-4">
                  {`${messages.manage.after}${rateTextOf(change.item, messages)}`}
                </span>
              )}
            </li>
          ))}
        </ol>
        <p className="text-sm">{messages.exchangeRateSettings.confirmNotice}</p>
        {update.isError && (
          <ProblemMessage
            error={update.error}
            fieldLabels={itemFieldLabels(messages, changes.length)}
          />
        )}
      </ConfirmationPanel>
    );
  }
  return (
    <form
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          const next = changesOf(rates, values, criterion, messages);
          setHasNoChanges(next.length === 0);
          if (next.length === 0) return;
          onSaving();
          update.reset();
          setChanges(next);
        })(event)
      }
    >
      {hasNoChanges && <output className="block text-sm">{messages.manage.noChanges}</output>}
      {rates.length === 0 ? (
        <p className="text-sm">{messages.exchangeRates.empty}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {rates.map((rate, index) => (
            <ExchangeRateRow
              key={`${rate.source.evaluationCriterionId}-${rate.target.evaluationCriterionId}`}
              control={form.control}
              rate={rate}
              index={index}
            />
          ))}
        </ul>
      )}
      <ExchangeRateAdditions control={form.control} />
      <div>
        <Button type="submit">{messages.form.confirm}</Button>
      </div>
    </form>
  );
}

/**
 * 一覧の倍率の1件の表示と入力欄。
 * 編集できる倍率は倍率・状態・削除を、交換元として管理する倍率は削除だけを入力できる。
 */
function ExchangeRateRow({
  control,
  rate,
  index,
}: Readonly<{ control: Control<ExchangeRateFormValues>; rate: ExchangeRate; index: number }>) {
  const messages = useMessages();
  const pairLabel = pairLabelOf(rate);
  return (
    <li className="flex flex-col gap-2 rounded border border-separator p-3 text-sm">
      <p className="font-bold">
        {`${criterionTextOf(rate.source, messages)} → ${criterionTextOf(rate.target, messages)}`}
      </p>
      <p>
        {[
          rateTextOf(rate, messages),
          rate.exchangeAvailable
            ? messages.exchangeRates.available
            : rate.unavailableReasons
                .map((reason) => messages.exchangeRates.unavailableReasons[reason])
                .join(" "),
        ].join(messages.common.listSeparator)}
      </p>
      {rate.editable ? (
        <>
          <TextFormField
            control={control}
            name={`rows.${index}.multiplier`}
            label={formatMessage(messages.exchangeRateSettings.multiplierOf, { pair: pairLabel })}
            inputMode="decimal"
          />
          <RadioFormField
            control={control}
            name={`rows.${index}.status`}
            label={formatMessage(messages.exchangeRateSettings.statusOf, { pair: pairLabel })}
            options={RATE_STATUSES.map((value) => ({
              value,
              label: messages.exchangeRates.statuses[value],
            }))}
          />
        </>
      ) : (
        <p className="text-xs text-muted">{messages.exchangeRateSettings.deleteOnly}</p>
      )}
      <SwitchFormField
        control={control}
        name={`rows.${index}.remove`}
        label={formatMessage(messages.exchangeRateSettings.removeOf, { pair: pairLabel })}
      />
    </li>
  );
}

/**
 * 新しい方向の交換倍率の入力欄。
 */
function ExchangeRateAdditions({
  control,
}: Readonly<{ control: Control<ExchangeRateFormValues> }>) {
  const messages = useMessages();
  const { fields, append, remove } = useFieldArray({ control, name: "additions" });
  const { listRef, addButtonRef, afterRemove } = useListFocus();
  const labels = messages.exchangeRateSettings.addition;
  return (
    <div className="flex flex-col gap-3">
      <ol ref={listRef} className="flex flex-col gap-3">
        {fields.map((field, index) => {
          const label = (template: string) => formatMessage(template, { index: index + 1 });
          return (
            <li key={field.id} className="flex flex-col gap-2 rounded border border-separator p-3">
              <RadioFormField
                control={control}
                name={`additions.${index}.direction`}
                label={label(labels.direction)}
                options={DIRECTIONS.map((value) => ({
                  value,
                  label: messages.exchangeRateSettings.directions[value],
                }))}
              />
              <TextFormField
                control={control}
                name={`additions.${index}.otherId`}
                label={label(labels.otherId)}
              />
              <TextFormField
                control={control}
                name={`additions.${index}.multiplier`}
                label={label(labels.multiplier)}
                inputMode="decimal"
              />
              <RadioFormField
                control={control}
                name={`additions.${index}.status`}
                label={label(labels.status)}
                options={RATE_STATUSES.map((value) => ({
                  value,
                  label: messages.exchangeRates.statuses[value],
                }))}
              />
              <div>
                <Button
                  size="sm"
                  variant="danger-soft"
                  onPress={() => {
                    afterRemove(index);
                    remove(index);
                  }}
                >
                  <Trash2 aria-hidden="true" size={16} />
                  {label(labels.remove)}
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      <div>
        <Button
          ref={addButtonRef}
          variant="secondary"
          onPress={() =>
            append({ direction: "TO_THIS", otherId: "", multiplier: "", status: "ACTIVE" })
          }
        >
          <Plus aria-hidden="true" size={16} />
          {messages.exchangeRateSettings.add}
        </Button>
      </div>
    </div>
  );
}

/**
 * 交換倍率のCSVの行ごとの確認の内容。
 */
function ExchangeRateCsvRows({ preview }: Readonly<{ preview: ExchangeRateCsvPreview }>) {
  const messages = useMessages();
  return (
    <table aria-label={messages.csv.rows} className="w-full text-left text-sm">
      <thead>
        <tr>
          <th scope="col">{messages.csv.row}</th>
          <th scope="col">{messages.manage.action}</th>
          <th scope="col">{messages.exchangeRateSettings.source}</th>
          <th scope="col">{messages.exchangeRateSettings.target}</th>
          <th scope="col">{messages.exchangeRateSettings.multiplier}</th>
          <th scope="col">{messages.targets.status}</th>
        </tr>
      </thead>
      <tbody>
        {preview.rows.map((row) => (
          <tr key={row.row}>
            <td>{row.row}</td>
            <td>{messages.manage.actions[row.action]}</td>
            <td>{row.sourceEvaluationCriterionId}</td>
            <td>{row.targetEvaluationCriterionId}</td>
            <td>{row.multiplier ?? ""}</td>
            <td>{row.status === null ? "" : messages.exchangeRates.statuses[row.status]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
