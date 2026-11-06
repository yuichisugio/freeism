import { Button, Input, Label, TextField } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useState } from "react";

import type { EvaluationResult } from "../../../shared/contracts/direct-evaluation";
import type { EvaluationCriterionDetail } from "../../../shared/contracts/evaluation-criterion";
import { formatAmountForDisplay } from "../../../shared/utils/amount-display";
import { formatDateTime } from "../../i18n/format";
import { useMessages } from "../../i18n/messages";
import { apiQueryOptions } from "../../query/api-query";
import { LoadState } from "../load-state";
import { PageNavigation } from "../page-navigation";
import { FieldList } from "../target-display";
import { recipientTextOf, resolutionTextOf } from "./recipient-text";

/**
 * 評価軸の管理画面の経路。
 * 絞り込みとページを、管理画面のURLのクエリで持つ。
 */
const manageRoute = getRouteApi("/criteria/$evaluationCriterionId/manage");

/**
 * 評価結果の一覧の、絞り込みの入力欄。
 * 管理画面のクエリの名前と、APIの絞り込みの名前の組とする。
 */
const FILTERS = [
  { param: "month", apiField: "evaluationMonth" },
  { param: "entry", apiField: "firstLedgerEntryId" },
  { param: "actor", apiField: "actorUserId" },
  { param: "requestId", apiField: "requestId" },
] as const;

/**
 * 絞り込みのクエリの名前。
 */
type FilterParam = (typeof FILTERS)[number]["param"];

/**
 * 評価軸の管理画面の、評価結果の一覧のタブ。
 * 登録した直接評価と代用評価を、登録日時の新しい順に20件ずつ表示する。
 * 評価対象月・初回履歴ID・操作者・通信IDで絞り込み、絞り込みとページはURLに書く。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidevaluations
 * @see ../../routes/criteria/$evaluationCriterionId/manage-evaluations.test.tsx
 */
export function EvaluationResultsPanel({
  criterion,
}: Readonly<{ criterion: EvaluationCriterionDetail }>) {
  const messages = useMessages();
  const search = manageRoute.useSearch();
  const navigate = manageRoute.useNavigate();
  const results = useQuery(
    apiQueryOptions<{
      data: EvaluationResult[];
      meta: { page: number; hasPrevious: boolean; hasNext: boolean };
    }>({
      path: `/evaluation-criteria/${encodeURIComponent(criterion.id)}/evaluations`,
      body: {
        page: search.page ?? 1,
        ...Object.fromEntries(
          FILTERS.flatMap(({ param, apiField }) =>
            search[param] === undefined ? [] : [[apiField, search[param]]],
          ),
        ),
      },
      access: "session",
      keepPreviousPage: true,
    }),
  );
  return (
    <>
      <EvaluationFilters />
      <LoadState
        query={results}
        isEmpty={({ data }) => data.length === 0}
        empty={<p className="text-sm">{messages.evaluationResults.empty}</p>}
      >
        {({ data, meta }) => (
          <>
            <ul className="divide-y divide-separator">
              {data.map((item) => (
                <EvaluationResultItem key={item.firstLedgerEntryId} item={item} />
              ))}
            </ul>
            <PageNavigation
              meta={meta}
              onChange={(page) =>
                void navigate({
                  search: (previous) => ({ ...previous, page: page === 1 ? undefined : page }),
                  resetScroll: false,
                })
              }
            />
          </>
        )}
      </LoadState>
    </>
  );
}

/**
 * 評価結果の絞り込み。
 * 絞り込むと、入力した条件をURLに書いて最初のページへ戻す。
 */
function EvaluationFilters() {
  const messages = useMessages();
  const search = manageRoute.useSearch();
  const navigate = manageRoute.useNavigate();
  const [inputs, setInputs] = useState<Record<FilterParam, string>>(() => ({
    month: search.month ?? "",
    entry: search.entry ?? "",
    actor: search.actor ?? "",
    requestId: search.requestId ?? "",
  }));
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void navigate({
          search: {
            tab: "evaluations",
            ...Object.fromEntries(
              FILTERS.flatMap(({ param }) => {
                const value = inputs[param].trim();
                return value === "" ? [] : [[param, value]];
              }),
            ),
          },
          resetScroll: false,
        });
      }}
    >
      {FILTERS.map(({ param }) => (
        <TextField
          key={param}
          value={inputs[param]}
          onChange={(value) => setInputs((previous) => ({ ...previous, [param]: value }))}
          className="w-48"
        >
          <Label>{messages.evaluationResults.filters[param]}</Label>
          <Input placeholder={param === "month" ? "2026-11" : undefined} />
        </TextField>
      ))}
      <Button type="submit" variant="secondary">
        {messages.criterion.filter}
      </Button>
    </form>
  );
}

/**
 * 評価結果の1件。
 * 本人が受領した評価は、受領した本人のプロフィールへのリンクを置く。
 */
function EvaluationResultItem({ item }: Readonly<{ item: EvaluationResult }>) {
  const messages = useMessages();
  const labels = messages.evaluationResults;
  return (
    <li className="py-3">
      <FieldList
        fields={[
          [labels.firstLedgerEntryId, item.firstLedgerEntryId],
          [labels.kind, messages.history.kinds[item.kind]],
          [messages.directEvaluations.evaluationMonth, item.evaluationMonth],
          [messages.directEvaluations.evaluationAt, item.evaluationAt],
          [labels.initialAmount, formatAmountForDisplay(item.initialAmount)],
          [labels.currentAmount, formatAmountForDisplay(item.currentAmount)],
          [
            messages.directEvaluations.recipient,
            item.recipient === null ? null : recipientTextOf(item.recipient),
          ],
          [
            messages.directEvaluations.resolution,
            item.recipientResolution === null
              ? null
              : resolutionTextOf(item.recipientResolution, messages),
          ],
          [
            labels.recipientUserId,
            item.recipientUserId === null ? null : (
              <Link
                key="recipientUserId"
                to="/user-profile/$userId"
                params={{ userId: item.recipientUserId }}
                className="underline"
              >
                {item.recipientUserId}
              </Link>
            ),
          ],
          [
            messages.directEvaluations.receipt,
            messages.directEvaluations.receiptStatuses[item.receiptStatus],
          ],
          [labels.receivedAt, item.receivedAt === null ? null : formatDateTime(item.receivedAt)],
          [labels.memo, item.memo],
          [labels.actorUserId, item.actorUserId],
          [labels.requestId, item.requestId],
          [labels.createdAt, formatDateTime(item.createdAt)],
        ]}
      />
    </li>
  );
}
