import { Button, Checkbox, CheckboxGroup, Label } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import type {
  MyNotification,
  NotificationReadChange,
  UnreadCount,
} from "../../../shared/contracts/notifications";
import type { SuccessBody } from "../../../shared/contracts/success-body";
import {
  NOTIFICATION_READ_FILTERS,
  NOTIFICATION_TYPES,
} from "../../../shared/schemas/notifications";
import { requestApi } from "../../api/api-client";
import { CompletionNotice } from "../../components/confirmation-panel";
import { FilterSelect } from "../../components/filter-select";
import { LoadState } from "../../components/load-state";
import {
  notificationSourceText,
  notificationTitle,
  ReadStateChip,
} from "../../components/notification-display";
import { PageLayout } from "../../components/page-layout";
import { PageNavigation } from "../../components/page-navigation";
import { ProblemMessage } from "../../components/problem-message";
import { SearchInput } from "../../components/search-input";
import { SignInGate } from "../../components/sign-in-gate";
import { formatDateTime } from "../../i18n/format";
import { useLanguage } from "../../i18n/language";
import { formatMessage, useMessages } from "../../i18n/messages";
import { API_QUERY_KEY_ROOT } from "../../query/api-query";
import {
  type NotificationConditions,
  notificationsQueryOptions,
} from "../../query/notification-queries";
import { searchChoiceOf, searchChoicesOf, searchPageOf, searchTextOf } from "../../search-params";

/**
 * 通知の一覧の画面のクエリ。
 * 絞り込みとページに加え、詳細で削除した後は`deleted`を受け取って完了を案内する。
 */
type NotificationsSearch = NotificationConditions & { deleted?: true };

/**
 * 一覧の操作の完了の案内。
 * 未読に戻す操作は、続けて別の通知で行っても案内を作り直して読み上げるよう、通知のIDを持つ。
 */
type ListNotice = { kind: "allRead" } | { kind: "markedUnread"; notificationId: string };

export const Route = createFileRoute("/notifications/")({
  validateSearch: (search): NotificationsSearch => {
    const read = searchChoiceOf(search.read, NOTIFICATION_READ_FILTERS);
    const q = searchTextOf(search.q)?.trim();
    return {
      read: read === "ALL" ? undefined : read,
      types: searchChoicesOf(search.types, NOTIFICATION_TYPES),
      q: q === "" ? undefined : q,
      page: searchPageOf(search.page),
      deleted: search.deleted === true ? true : undefined,
    };
  },
  component: NotificationsPage,
});

/**
 * 通知の一覧の画面。
 * ヘッダーの通知のベルとホームの通知の導線の移動先とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知の閲覧と保存
 * @see ./notifications.test.tsx
 */
function NotificationsPage() {
  const messages = useMessages();
  return (
    <SignInGate title={messages.pageTitles.notifications}>
      {() => (
        <PageLayout title={messages.pageTitles.notifications}>
          <Notifications />
        </PageLayout>
      )}
    </SignInGate>
  );
}

/**
 * ログイン中の本人の通知の一覧。
 * 新しい順に20件ずつ表示し、既読状態・種類・検索語で絞り込む。
 * 絞り込みとページは画面のURLへ書き、条件を変えたら最初のページへ戻す。
 * 一覧を開くだけでは既読にせず、「すべて既読」と、既読の通知を未読に戻す操作を置く。
 */
function Notifications() {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const { deleted, ...conditions } = Route.useSearch();
  const navigate = Route.useNavigate();
  const notifications = useQuery(notificationsQueryOptions(conditions));
  const [notice, setNotice] = useState<ListNotice | null>(null);
  const readAll = useMutation({
    mutationFn: () =>
      requestApi<SuccessBody<UnreadCount>>("/me/notifications/read-all", { method: "POST" }),
    onSuccess: () => {
      setNotice({ kind: "allRead" });
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  // 絞り込みを変えたら、最初のページへ戻し、前の操作の完了の案内を消す。
  const changeConditions = (changed: Omit<NotificationConditions, "page">) => {
    setNotice(null);
    void navigate({
      search: (previous) => ({ ...previous, ...changed, page: undefined, deleted: undefined }),
    });
  };
  const unreadCount = notifications.data?.meta.unreadCount;

  return (
    <div className="mt-4 flex flex-col gap-4">
      {deleted && <CompletionNotice title={messages.notifications.deleted} />}
      {notice !== null && (
        <CompletionNotice
          key={notice.kind === "markedUnread" ? notice.notificationId : notice.kind}
          title={messages.notifications[notice.kind]}
        />
      )}
      <div className="flex flex-wrap items-center gap-3">
        {unreadCount !== undefined && (
          <span className="font-bold">
            {formatMessage(messages.notifications.unreadCount, { count: unreadCount })}
          </span>
        )}
        <Button
          variant="secondary"
          size="sm"
          isDisabled={unreadCount === undefined || unreadCount === 0}
          isPending={readAll.isPending}
          onPress={() => {
            setNotice(null);
            readAll.mutate();
          }}
        >
          {messages.notifications.markAllRead}
        </Button>
      </div>
      {readAll.isError && <ProblemMessage error={readAll.error} />}
      <SearchInput
        q={conditions.q}
        label={messages.notifications.query}
        placeholder={messages.notifications.placeholder}
        submitLabel={messages.notifications.submit}
        onSubmit={(q) => changeConditions({ q })}
      />
      <div className="flex flex-wrap items-end gap-4">
        <FilterSelect
          label={messages.notifications.readFilter}
          value={conditions.read ?? "ALL"}
          options={NOTIFICATION_READ_FILTERS.map((filter) => ({
            value: filter,
            label: messages.notifications.readFilters[filter],
          }))}
          onChange={(read) => changeConditions({ read: read === "ALL" ? undefined : read })}
        />
        <CheckboxGroup
          value={conditions.types ?? []}
          onChange={(values) =>
            changeConditions({ types: searchChoicesOf(values, NOTIFICATION_TYPES) })
          }
          className="flex flex-wrap gap-4"
        >
          <Label>{messages.notifications.types}</Label>
          {NOTIFICATION_TYPES.map((type) => (
            <Checkbox key={type} value={type}>
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                {messages.notifications.typeLabels[type]}
              </Checkbox.Content>
            </Checkbox>
          ))}
        </CheckboxGroup>
      </div>
      <LoadState
        query={notifications}
        isEmpty={({ data }) => data.length === 0}
        empty={<p>{messages.notifications.empty}</p>}
      >
        {({ data, meta }) => (
          <>
            <ul aria-label={messages.notifications.list} className="divide-y divide-separator">
              {data.map((notification) => (
                <NotificationItem
                  key={notification.notificationId}
                  notification={notification}
                  onMarkedUnread={() =>
                    setNotice({
                      kind: "markedUnread",
                      notificationId: notification.notificationId,
                    })
                  }
                />
              ))}
            </ul>
            <PageNavigation
              meta={meta}
              onChange={(page) =>
                void navigate({
                  search: (previous) => ({
                    ...previous,
                    page: page === 1 ? undefined : page,
                    deleted: undefined,
                  }),
                })
              }
            />
          </>
        )}
      </LoadState>
    </div>
  );
}

/**
 * 通知の一覧の1件。
 * タイトル（詳細へのリンク）・種類・送信元・受信日時・既読状態を表示し、既読の通知には未読に戻す操作を置く。
 * 未読に戻すと操作のボタンが消えるため、`onMarkedUnread`で一覧の上に完了を案内させる。
 * 未読は太字にして、既読と見分けやすくする。
 */
function NotificationItem({
  notification,
  onMarkedUnread,
}: Readonly<{ notification: MyNotification; onMarkedUnread: () => void }>) {
  const messages = useMessages();
  const language = useLanguage();
  const queryClient = useQueryClient();
  const markUnread = useMutation({
    mutationFn: () =>
      requestApi<SuccessBody<NotificationReadChange>>(
        `/me/notifications/${encodeURIComponent(notification.notificationId)}`,
        { method: "PATCH", body: { read: false } },
      ),
    onSuccess: () => {
      onMarkedUnread();
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  const isUnread = notification.readAt === null;
  const title = notificationTitle(notification, messages, language);
  return (
    <li className="flex flex-col gap-1 py-2">
      <Link
        to="/notifications/$notificationId"
        params={{ notificationId: notification.notificationId }}
        className={isUnread ? "font-bold underline" : "underline"}
      >
        {title}
      </Link>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <ReadStateChip readAt={notification.readAt} />
        <span>{messages.notifications.typeLabels[notification.notificationType]}</span>
        <span>{notificationSourceText(notification.targets, messages)}</span>
        <span className="text-muted">{formatDateTime(notification.createdAt)}</span>
        {!isUnread && (
          <Button
            variant="ghost"
            size="sm"
            aria-label={formatMessage(messages.notifications.markUnreadOf, { title })}
            isPending={markUnread.isPending}
            onPress={() => markUnread.mutate()}
          >
            {messages.notifications.markUnread}
          </Button>
        )}
      </div>
      {markUnread.isError && <ProblemMessage error={markUnread.error} />}
    </li>
  );
}
