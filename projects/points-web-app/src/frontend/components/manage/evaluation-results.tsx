import { Button, Input, Label, TextField } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { useState } from "react";

import type { EvaluationResult } from "../../../shared/contracts/direct-evaluation";
import type { EvaluationCriterionDetail } from "../../../shared/contracts/evaluation-criterion";
import { formatDateTime } from "../../i18n/format";
import { type Messages, useMessages } from "../../i18n/messages";
import { apiQueryOptions } from "../../query/api-query";
import { Amount } from "../amount";
import { DataTable, type DataTableRow } from "../data-table";
import { LoadState } from "../load-state";
import { PageNavigation } from "../page-navigation";
import { EmptyNotice } from "../row-list";
import { UnclaimedChip } from "./receipt-status";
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
        empty={<EmptyNotice>{messages.evaluationResults.empty}</EmptyNotice>}
      >
        {({ data, meta }) => (
          <>
            <DataTable
              label={messages.criterionManage.tabs.evaluations}
              columns={[
                { label: messages.directEvaluations.evaluationMonth },
                { label: messages.directEvaluations.recipient },
                { label: messages.evaluationResults.kind },
                { label: messages.evaluationResults.initialAmount, isNumber: true },
                { label: messages.evaluationResults.currentAmount, isNumber: true },
                { label: messages.directEvaluations.receipt },
                { label: messages.evaluationResults.memo },
                { label: messages.directEvaluations.evaluationAt },
                { label: messages.evaluationResults.createdAt },
                { label: messages.evaluationResults.actorUserId },
                { label: messages.evaluationResults.firstLedgerEntryId },
                { label: messages.evaluationResults.requestId },
              ]}
              rows={data.map((item) => resultRowOf(item, messages))}
              isOneLine
            />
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
      className="grid items-end gap-3 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]"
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
        >
          <Label>{messages.evaluationResults.filters[param]}</Label>
          <Input placeholder={param === "month" ? "2026-11" : undefined} />
        </TextField>
      ))}
      <Button type="submit" variant="outline">
        {messages.criterion.filter}
      </Button>
    </form>
  );
}

/**
 * 長い文を置くセル。
 * 1行にそろえる表の中でも折り返し、ほかの列を遠くへ押し出さない。
 */
const LONG_CELL_CLASS = "w-max max-w-80 whitespace-normal wrap-anywhere";

/**
 * 評価結果の1行。
 * 本人が受領した評価は、受領した本人のプロフィールへのリンクを、入力した宛先の上に置く。
 */
function resultRowOf(item: EvaluationResult, messages: Messages): DataTableRow {
  return {
    key: item.firstLedgerEntryId,
    cells: [
      item.evaluationMonth,
      <div key="recipient" className={`flex flex-col ${LONG_CELL_CLASS}`}>
        {item.recipientUserId !== null && (
          <Link
            to="/user-profile/$userId"
            params={{ userId: item.recipientUserId }}
            className="font-semibold hover:underline"
          >
            {item.recipientUserId}
          </Link>
        )}
        {item.recipient !== null && <span>{recipientTextOf(item.recipient)}</span>}
        {item.recipientResolution !== null && (
          <span className="text-[13px] text-muted">
            {resolutionTextOf(item.recipientResolution, messages)}
          </span>
        )}
      </div>,
      messages.history.kinds[item.kind],
      <Amount key="initialAmount" value={item.initialAmount} />,
      <strong key="currentAmount">
        <Amount value={item.currentAmount} />
      </strong>,
      item.receiptStatus === "UNCLAIMED" ? (
        <UnclaimedChip key="receipt" />
      ) : item.receivedAt === null ? (
        messages.directEvaluations.receiptStatuses.RECEIVED
      ) : (
        formatDateTime(item.receivedAt)
      ),
      item.memo !== null && (
        <div key="memo" className={LONG_CELL_CLASS}>
          {item.memo}
        </div>
      ),
      item.evaluationAt,
      formatDateTime(item.createdAt),
      item.actorUserId,
      item.firstLedgerEntryId,
      item.requestId,
    ],
  };
}
