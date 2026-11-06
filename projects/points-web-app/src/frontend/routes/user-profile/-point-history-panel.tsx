import { Button, Card, Chip } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import {
  POINT_HISTORY_KINDS,
  type PointHistoryBody,
  type PointHistoryItem,
} from "../../../shared/contracts/point-history";
import type { UserProfile } from "../../../shared/contracts/user-profile";
import { formatAmountForDisplay } from "../../../shared/utils/amount-display";
import { FilterSelect } from "../../components/filter-select";
import { LoadState } from "../../components/load-state";
import { PageNavigation } from "../../components/page-navigation";
import { HiddenNotice } from "../../components/target-display";
import { formatDateTime, formatDeltaAmount } from "../../i18n/format";
import { formatMessage, useMessages } from "../../i18n/messages";
import { apiQueryOptions } from "../../query/api-query";
import type { UserProfileSearch } from "./$userId";

/**
 * 絞り込みを指定しない選択肢の値。
 */
const ALL = "ALL";

/**
 * 利用者の公開履歴のタブ。
 * 種類・評価軸で絞り込み、新しい順に20件ずつ表示する。
 * 訂正には訂正前後の額と、元の公開履歴（同じ初回履歴IDの初回と訂正）へのリンクを表示する。
 * 履歴区画を公開していなければ、「この情報は非表示です」と案内する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント増減履歴
 * @see ./user-profile.test.tsx
 */
export function PointHistoryPanel({
  profile,
  search,
}: Readonly<{ profile: UserProfile; search: UserProfileSearch }>) {
  const messages = useMessages();
  const navigate = useNavigate({ from: "/user-profile/$userId" });
  if (!profile.history.isPublic) return <HiddenNotice />;
  // 絞り込みを変えたら、最初のページへ戻す。
  const changeFilter = (filter: Pick<UserProfileSearch, "kind" | "criterion" | "entry">) =>
    void navigate({
      search: (previous) => ({ ...previous, ...filter, page: undefined }),
      resetScroll: false,
    });
  const criteria = "items" in profile.points ? profile.points.items : [];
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
          options={[
            { value: ALL, label: messages.history.allCriteria },
            ...criteria.map((item) => ({ value: item.evaluationCriterionId, label: item.name })),
            // URLで指定された評価軸が一覧にない場合も、選んでいる値をIDとして示す。
            // URLの値を評価軸の名前の位置に出さず、細工したリンクで任意の文を名前のように見せない。
            ...(search.criterion === undefined ||
            criteria.some((item) => item.evaluationCriterionId === search.criterion)
              ? []
              : [
                  {
                    value: search.criterion,
                    label: formatMessage(messages.targets.id, { id: search.criterion }),
                  },
                ]),
          ]}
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
      <HistoryList userId={profile.id} search={search} />
    </div>
  );
}

/**
 * 公開履歴の1ページ。
 */
function HistoryList({ userId, search }: Readonly<{ userId: string; search: UserProfileSearch }>) {
  const messages = useMessages();
  const navigate = useNavigate({ from: "/user-profile/$userId" });
  const history = useQuery(
    apiQueryOptions<PointHistoryBody>({
      path: `/users/${encodeURIComponent(userId)}/history`,
      body: {
        page: search.page ?? 1,
        kind: search.kind,
        evaluationCriterionId: search.criterion,
        firstLedgerEntryId: search.entry,
      },
      access: "public",
      keepPreviousPage: true,
    }),
  );
  return (
    <LoadState
      query={history}
      isEmpty={({ data }) => data.length === 0}
      empty={<p className="text-sm">{messages.history.empty}</p>}
    >
      {({ data, meta }) => (
        <>
          <ul className="flex flex-col gap-2">
            {data.map((item) => (
              <li
                key={`${item.occurredAt} ${item.kind} ${item.isCorrection} ${item.changes[0]?.firstLedgerEntryId}`}
              >
                <HistoryCard item={item} search={search} />
              </li>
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
  );
}

/**
 * 履歴の1件。
 * 発生日時・種類・評価対象月・評価日時・精算したサービスと、評価軸ごとの増減を表示する。
 */
function HistoryCard({
  item,
  search,
}: Readonly<{ item: PointHistoryItem; search: UserProfileSearch }>) {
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
              {item.isCorrection && search.entry !== change.firstLedgerEntryId && (
                <Link
                  from="/user-profile/$userId"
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
