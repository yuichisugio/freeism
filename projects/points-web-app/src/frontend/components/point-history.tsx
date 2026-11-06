import { Button, Card, Chip } from "@heroui/react";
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
import { formatDateTime, formatDeltaAmount } from "../i18n/format";
import { formatMessage, useMessages } from "../i18n/messages";
import { apiQueryOptions } from "../query/api-query";
import { searchChoiceOf, searchPageOf, searchTextOf } from "../search-params";
import { FilterSelect } from "./filter-select";
import { LoadState } from "./load-state";
import { PageNavigation } from "./page-navigation";
import { withUnlistedIdOptions } from "./target-display";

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
    <div className="mt-4 flex flex-col gap-4">
      <div className="flex flex-wrap gap-4">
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
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{messages.history.entryFiltered}</span>
          <Button variant="secondary" size="sm" onPress={() => changeFilter({ entry: undefined })}>
            {messages.history.clearEntry}
          </Button>
        </div>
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
        <p className="text-sm">
          {access === "public" ? messages.history.empty : messages.history.emptyOwn}
        </p>
      }
    >
      {({ data, meta }) => (
        <>
          <ul className="flex flex-col gap-2">
            {data.map((item) => (
              <li
                key={`${item.occurredAt} ${item.kind} ${item.isCorrection} ${item.changes[0]?.firstLedgerEntryId}`}
              >
                <HistoryCard item={item} entry={search.entry} />
              </li>
            ))}
          </ul>
          <PageNavigation meta={meta} onChange={onPageChange} />
        </>
      )}
    </LoadState>
  );
}

/**
 * 履歴の1件。
 * 発生日時・種類・評価対象月・評価日時・精算したサービスと、評価軸ごとの増減を表示する。
 * 本人の取得で返す受領日時・適用倍率・譲渡の相手も表示する。
 */
function HistoryCard({ item, entry }: Readonly<{ item: PointHistoryItem; entry?: string }>) {
  const messages = useMessages();
  return (
    <Card>
      <Card.Content className="flex flex-col gap-2 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold">{messages.history.kinds[item.kind]}</span>
          {item.isCorrection && <Chip size="sm">{messages.history.correction}</Chip>}
          <span className="text-muted">{formatDateTime(item.occurredAt)}</span>
        </div>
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
          <p className="flex flex-wrap gap-2">
            <span className="text-muted">{messages.history.counterparty}</span>
            <Link
              to="/user-profile/$userId"
              params={{ userId: item.counterpartyUserId }}
              className="underline"
            >
              {item.counterpartyUserId}
            </Link>
          </p>
        )}
        <ul className="flex flex-col gap-1">
          {item.changes.map((change) => (
            <li key={change.firstLedgerEntryId} className="flex flex-wrap items-center gap-2">
              <Link
                to="/criteria/$evaluationCriterionId"
                params={{ evaluationCriterionId: change.evaluationCriterionId }}
                className="underline"
              >
                {change.name}
              </Link>
              <span className="font-mono">{formatDeltaAmount(change.deltaAmount)}</span>
              {change.previousAmount !== undefined && change.currentAmount !== undefined && (
                <span>
                  {formatMessage(messages.history.correctionAmounts, {
                    previous: formatAmountForDisplay(change.previousAmount),
                    current: formatAmountForDisplay(change.currentAmount),
                  })}
                </span>
              )}
              {change.receivedAt !== undefined && (
                <span className="text-muted">
                  {formatMessage(messages.history.receivedAt, {
                    at: formatDateTime(change.receivedAt),
                  })}
                </span>
              )}
              {item.isCorrection && entry !== change.firstLedgerEntryId && (
                <Link
                  to="."
                  search={{ tab: "history", entry: change.firstLedgerEntryId }}
                  className="underline"
                >
                  {messages.history.originalEntry}
                </Link>
              )}
            </li>
          ))}
        </ul>
      </Card.Content>
    </Card>
  );
}

/**
 * 評価日時を表示する形にする。
 * 日付だけの値（`YYYY-MM-DD`）はそのまま、日時はUTCで表示する。
 */
function evaluationAtText(evaluationAt: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(evaluationAt) ? evaluationAt : formatDateTime(evaluationAt);
}
