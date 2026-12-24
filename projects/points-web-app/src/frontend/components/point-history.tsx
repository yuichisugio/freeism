import { Alert, Button, Chip } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import {
  POINT_HISTORY_KINDS,
  type PointHistoryBody,
  type PointHistoryItem,
  type PointHistoryKind,
} from "../../shared/contracts/point-history";
import { formatAmountForDisplay } from "../../shared/utils/amount-display";
import type { ApiAccess } from "../api/api-client";
import { formatDateTime } from "../i18n/format";
import { formatMessage, useMessages } from "../i18n/messages";
import { apiQueryOptions } from "../query/api-query";
import { searchChoiceOf, searchPageOf, searchTextOf } from "../search-params";
import { DeltaAmount } from "./amount";
import { DataTable } from "./data-table";
import { FilterSelect } from "./filter-select";
import { LoadState } from "./load-state";
import { PageNavigation } from "./page-navigation";
import { EmptyNotice } from "./row-list";
import { CriterionLink, withUnlistedIdOptions } from "./target-display";

/**
 * 絞り込みを指定しない選択肢の値。
 */
const ALL = "ALL";

/**
 * 履歴のタブのクエリ。
 * 履歴の種類・評価軸・ページ・増減対象の初回履歴IDで絞り込む。
 */
export interface PointHistorySearch {
  kind?: PointHistoryKind;
  criterion?: string;
  page?: number;
  entry?: string;
}

/**
 * 元の履歴を開く画面。
 */
type HistoryPage = "." | "/settings/points";

/**
 * 画面のクエリから、履歴のタブの絞り込みを読む。
 * @see ../search-params.ts
 */
export function pointHistorySearchOf(search: Record<string, unknown>): PointHistorySearch {
  return {
    kind: searchChoiceOf(search.kind, POINT_HISTORY_KINDS),
    criterion: searchTextOf(search.criterion),
    page: searchPageOf(search.page),
    entry: searchTextOf(search.entry),
  };
}

/**
 * 利用者の履歴のタブ。
 * 種類・評価軸で絞り込み、新しい順に20件ずつ表示する。
 * 訂正には訂正前後の額と、元の履歴（同じ初回履歴IDの初回と訂正）へのリンクを表示する。
 * 公開画面は公開の取得（`access: "public"`）、本人の設定画面は本人の取得（`access: "session"`）で同じAPIを使う。
 * 本人の取得は、受領日時・交換の適用倍率・譲渡の相手も返すため、返した項目を表示する。
 * 絞り込みとページは`onSearchChange`で画面のURLへ書く。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#ポイント増減履歴
 * @see ../routes/user-profile/user-profile.test.tsx
 * @see ../routes/settings/points.test.tsx
 */
export function PointHistoryPanel({
  userId,
  access,
  criteria,
  search,
  onSearchChange,
}: Readonly<{
  userId: string;
  access: ApiAccess;
  criteria: readonly { evaluationCriterionId: string; name: string }[];
  search: PointHistorySearch;
  onSearchChange: (change: PointHistorySearch) => void;
}>) {
  const messages = useMessages();
  // 絞り込みを変えたら、最初のページへ戻す。
  const changeFilter = (filter: Pick<PointHistorySearch, "kind" | "criterion" | "entry">) =>
    onSearchChange({ ...filter, page: undefined });
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap gap-2">
        <FilterSelect
          label={messages.history.kind}
          value={search.kind ?? ALL}
          options={[
            { value: ALL, label: messages.history.allKinds },
            ...POINT_HISTORY_KINDS.map((kind) => ({
              value: kind,
              label: messages.history.kinds[kind],
            })),
          ]}
          onChange={(kind) => changeFilter({ kind: kind === ALL ? undefined : kind })}
        />
        <FilterSelect
          label={messages.history.criterion}
          value={search.criterion ?? ALL}
          // URLで指定された評価軸が一覧にない場合も、選んでいる値をIDとして示す。
          options={withUnlistedIdOptions(
            [
              { value: ALL, label: messages.history.allCriteria },
              ...criteria.map((item) => ({ value: item.evaluationCriterionId, label: item.name })),
            ],
            [search.criterion],
            messages,
          )}
          onChange={(criterion) =>
            changeFilter({ criterion: criterion === ALL ? undefined : criterion })
          }
        />
      </div>
      {search.entry !== undefined && (
        <Alert className="items-center">
          <Alert.Content>
            <Alert.Title>{messages.history.entryFiltered}</Alert.Title>
          </Alert.Content>
          <Button variant="outline" size="sm" onPress={() => changeFilter({ entry: undefined })}>
            {messages.history.clearEntry}
          </Button>
        </Alert>
      )}
      <HistoryList
        userId={userId}
        access={access}
        search={search}
        onPageChange={(page) => onSearchChange({ page: page === 1 ? undefined : page })}
      />
    </div>
  );
}

/**
 * 履歴の1ページ。
 */
function HistoryList({
  userId,
  access,
  search,
  onPageChange,
}: Readonly<{
  userId: string;
  access: ApiAccess;
  search: PointHistorySearch;
  onPageChange: (page: number) => void;
}>) {
  const messages = useMessages();
  const history = useQuery(
    apiQueryOptions<PointHistoryBody>({
      path: `/users/${encodeURIComponent(userId)}/history`,
      body: {
        page: search.page ?? 1,
        kind: search.kind,
        evaluationCriterionId: search.criterion,
        firstLedgerEntryId: search.entry,
      },
      access,
      keepPreviousPage: true,
    }),
  );
  return (
    <LoadState
      query={history}
      isEmpty={({ data }) => data.length === 0}
      empty={
        <EmptyNotice>
          {access === "public" ? messages.history.empty : messages.history.emptyOwn}
        </EmptyNotice>
      }
    >
      {({ data, meta }) => (
        <>
          <PointHistoryTable items={data} entry={search.entry} />
          <PageNavigation meta={meta} onChange={onPageChange} />
        </>
      )}
    </LoadState>
  );
}

/**
 * 履歴の表。
 * 1件に複数の評価軸の増減があれば、評価軸と増減を同じ順に上下へ並べる。
 * `entry`は、表示中の絞り込みの初回履歴IDとする。
 * `historyPage`は、元の履歴を開く画面とする。履歴の画面と公開プロフィールでは、今の画面で開く。
 */
export function PointHistoryTable({
  items,
  entry,
  historyPage = ".",
}: Readonly<{ items: readonly PointHistoryItem[]; entry?: string; historyPage?: HistoryPage }>) {
  const messages = useMessages();
  return (
    <DataTable
      label={messages.pageTitles.history}
      columns={[
        { label: messages.history.occurredAt, isWideOnly: true },
        { label: messages.history.criterion },
        { label: messages.history.kind, isWideOnly: true },
        { label: messages.history.detail, isWideOnly: true },
        { label: messages.history.delta, isNumber: true },
      ]}
      rows={items.map((item) => ({
        key: `${item.occurredAt} ${item.kind} ${item.isCorrection} ${item.changes[0]?.firstLedgerEntryId}`,
        cells: [
          <span key="occurredAt" className="whitespace-nowrap text-muted">
            {formatDateTime(item.occurredAt)}
          </span>,
          <div key="criteria" className="flex flex-col gap-1">
            {item.changes.map((change) => (
              <CriterionLink
                key={change.firstLedgerEntryId}
                id={change.evaluationCriterionId}
                name={change.name}
                hasId={false}
              />
            ))}
          </div>,
          <span key="kind" className="whitespace-nowrap">
            {messages.history.kinds[item.kind]}
          </span>,
          <HistoryDetail key="detail" item={item} entry={entry} historyPage={historyPage} />,
          <div key="delta" className="flex flex-col gap-1">
            {item.changes.map((change) => (
              <DeltaAmount key={change.firstLedgerEntryId} value={change.deltaAmount} />
            ))}
          </div>,
        ],
        narrowDetail: (
          <div className="mt-0.5 text-[13px] text-muted">
            {messages.history.kinds[item.kind]}・{formatDateTime(item.occurredAt)}
            <HistoryDetail item={item} entry={entry} historyPage={historyPage} />
          </div>
        ),
      }))}
    />
  );
}

/**
 * 履歴の1件の内容。
 * 評価対象月・評価日時・精算したサービスと、訂正の前後の額を表示する。
 * 本人の取得で返す受領日時・適用倍率・譲渡の相手も表示する。
 */
function HistoryDetail({
  item,
  entry,
  historyPage,
}: Readonly<{ item: PointHistoryItem; entry: string | undefined; historyPage: HistoryPage }>) {
  const messages = useMessages();
  return (
    <div className="text-[13px] text-muted">
      {item.evaluationMonth !== null && (
        <p>
          {formatMessage(messages.history.evaluationMonth, { month: item.evaluationMonth })}
          {item.evaluationAt !== null &&
            ` ${formatMessage(messages.history.evaluationAt, { at: evaluationAtText(item.evaluationAt) })}`}
        </p>
      )}
      {item.settlementClient !== undefined && (
        <p>
          {formatMessage(messages.history.settlementClient, {
            name: item.settlementClient.name ?? item.settlementClient.clientId,
          })}
        </p>
      )}
      {item.exchangeMultiplier !== undefined && (
        <p>
          {formatMessage(messages.history.exchangeMultiplier, {
            multiplier: item.exchangeMultiplier,
          })}
        </p>
      )}
      {item.counterpartyUserId !== undefined && (
        <p className="flex flex-wrap gap-x-1">
          {messages.history.counterparty}
          <Link
            to="/user-profile/$userId"
            params={{ userId: item.counterpartyUserId }}
            className="wrap-anywhere underline"
          >
            {item.counterpartyUserId}
          </Link>
        </p>
      )}
      {item.changes.map((change) => (
        <HistoryChangeDetail
          key={change.firstLedgerEntryId}
          change={change}
          isCorrection={item.isCorrection}
          hasOriginalLink={item.isCorrection && entry !== change.firstLedgerEntryId}
          historyPage={historyPage}
        />
      ))}
    </div>
  );
}

/**
 * 評価軸ごとの、受領日時と、訂正の前後の額と、元の履歴へのリンク。
 */
function HistoryChangeDetail({
  change,
  isCorrection,
  hasOriginalLink,
  historyPage,
}: Readonly<{
  change: PointHistoryItem["changes"][number];
  isCorrection: boolean;
  hasOriginalLink: boolean;
  historyPage: HistoryPage;
}>) {
  const messages = useMessages();
  return (
    <>
      {change.receivedAt !== undefined && (
        <p>
          {formatMessage(messages.history.receivedAt, { at: formatDateTime(change.receivedAt) })}
        </p>
      )}
      {isCorrection && (
        <p className="flex flex-wrap items-center gap-x-2">
          <Chip size="sm">{messages.history.correction}</Chip>
          {change.previousAmount !== undefined && change.currentAmount !== undefined && (
            <span className="tabular-nums">
              {formatMessage(messages.history.correctionAmounts, {
                previous: formatAmountForDisplay(change.previousAmount),
                current: formatAmountForDisplay(change.currentAmount),
              })}
            </span>
          )}
          {hasOriginalLink && (
            <Link
              to={historyPage}
              search={{ tab: "history", entry: change.firstLedgerEntryId }}
              className="underline"
            >
              {messages.history.originalEntry}
            </Link>
          )}
        </p>
      )}
    </>
  );
}

/**
 * 評価日時を表示する形にする。
 * 日付だけの値（`YYYY-MM-DD`）はそのまま、日時はUTCで表示する。
 */
function evaluationAtText(evaluationAt: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(evaluationAt) ? evaluationAt : formatDateTime(evaluationAt);
}
