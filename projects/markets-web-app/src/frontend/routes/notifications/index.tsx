import { Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId, useRef } from "react";
import * as v from "valibot";

import {
  listNotificationsRequestSchema,
  type Notification,
  type NotificationReadState,
  notificationSchema,
  type UnreadNotifications,
} from "../../../shared/contracts/notifications.ts";
import { apiPath } from "../../api/api-client.ts";
import { AppLink } from "../../components/app-link.tsx";
import { DateTime } from "../../components/date-time.tsx";
import { FailureNotice } from "../../components/failure-notice.tsx";
import { Notice } from "../../components/notice.tsx";
import {
  type NotificationFilter,
  NotificationFilters,
} from "../../components/notifications/notification-filters.tsx";
import { NotificationTitle } from "../../components/notifications/notification-title.tsx";
import { useOneTimeSearch } from "../../components/one-time-search.ts";
import { PagedResult } from "../../components/paged-result.tsx";
import { PageHeading } from "../../components/panel.tsx";
import { useMessages } from "../../i18n/language.ts";
import { notificationMessages } from "../../i18n/messages/notification-messages.ts";
import { useApiMutation } from "../../query/api-mutation.ts";
import { notificationsQuery, useUnreadCount } from "../../query/notifications.ts";
import { searchChoice, searchList, searchPage, searchText } from "../../search-params.ts";

export const Route = createFileRoute("/notifications/")({
  staticData: { access: "user" },
  validateSearch: v.object({
    read: searchChoice(v.picklist(["UNREAD", "READ"])),
    types: searchList(notificationSchema.entries.notificationType),
    q: searchChoice(v.pipe(searchText, listNotificationsRequestSchema.entries.q)),
    page: searchPage,
    deleted: searchText,
  }),
  component: NotificationsScreen,
});

/**
 * 本人の通知の一覧。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知の閲覧と保存
 */
function NotificationsScreen() {
  const messages = useMessages(notificationMessages);
  const { read, types, q, page, ...search } = Route.useSearch();
  const { deleted } = useOneTimeSearch({ deleted: search.deleted });
  const navigate = Route.useNavigate();
  const notifications = useQuery(
    notificationsQuery({
      ...(read && { readFilter: read }),
      ...(types && { notificationTypes: types }),
      ...(q && { q }),
      ...(page && page > 1 && { page }),
    }),
  );
  const unreadCount = useUnreadCount();
  const readAll = useApiMutation<void, UnreadNotifications>(() => ({
    method: "POST",
    path: "/me/notifications/read-all",
    body: {},
  }));

  // 押したボタンが使えなくなる操作の後に、フォーカスを移す先。
  const listRef = useRef<HTMLElement>(null);
  const focusList = () => listRef.current?.focus();

  /** 条件を変えたら、1ページ目から表示する。 */
  const changeFilter = (changes: NotificationFilter) =>
    void navigate({
      search: (previous) => ({ ...previous, ...changes, page: undefined }),
      resetScroll: false,
    });

  return (
    <div className="mx-auto max-w-190">
      <PageHeading
        action={
          <Button
            isDisabled={unreadCount === 0}
            isPending={readAll.isPending}
            onPress={() => readAll.mutate(undefined, { onSuccess: focusList })}
            size="sm"
            variant="outline"
          >
            {messages.readAll}
          </Button>
        }
      >
        {messages.title}
      </PageHeading>
      {deleted && (
        <div className="mb-4">
          <Notice isFocused status="success">
            {messages.deleted}
          </Notice>
        </div>
      )}
      {readAll.error && (
        <div className="mb-4">
          <FailureNotice error={readAll.error} />
        </div>
      )}
      <NotificationFilters filter={{ read, types, q }} onChange={changeFilter} />
      <section aria-label={messages.title} ref={listRef} tabIndex={-1}>
        <PagedResult
          emptyMessage={messages.empty}
          onPageChange={(nextPage) =>
            void navigate({
              search: (previous) => ({ ...previous, page: nextPage }),
              resetScroll: false,
            })
          }
          query={notifications}
        >
          {(items) => (
            <ul className="bg-surface-secondary divide-separator divide-y rounded-3xl">
              {items.map((notification) => (
                <NotificationRow
                  key={notification.notificationId}
                  notification={notification}
                  // 既読だけの一覧では、未読に戻した行がなくなる。
                  onLeave={read === "READ" ? focusList : undefined}
                />
              ))}
            </ul>
          )}
        </PagedResult>
      </section>
    </div>
  );
}

function NotificationRow({
  notification,
  onLeave,
}: {
  notification: Notification;
  /** 未読に戻すと行がなくなる一覧で、フォーカスを引き取る。 */
  onLeave: (() => void) | undefined;
}) {
  const messages = useMessages(notificationMessages);
  const { notificationId, notificationType, readAt, createdAt } = notification;
  const isUnread = readAt === null;
  const rowRef = useRef<HTMLLIElement>(null);
  const titleId = useId();
  const markUnreadId = useId();
  const markUnread = useApiMutation<void, NotificationReadState>(() => ({
    method: "PATCH",
    path: apiPath`/me/notifications/${notificationId}`,
    body: { read: false },
  }));

  return (
    <li className="grid gap-2 px-4 py-3" ref={rowRef}>
      <div className="flex items-start gap-3">
        <span
          className={`mt-2 size-2 shrink-0 rounded-full ${isUnread ? "bg-accent" : "bg-transparent"}`}
        >
          <span className="sr-only">{isUnread ? messages.unread : messages.read}</span>
        </span>
        <div className="mr-auto min-w-0">
          <AppLink
            className={`wrap-anywhere ${isUnread ? "font-semibold" : ""}`}
            href={`/notifications/${encodeURIComponent(notificationId)}`}
            id={titleId}
          >
            <NotificationTitle notification={notification} />
          </AppLink>
          <p className="text-muted text-[13px]">
            {messages.types[notificationType]} / <DateTime value={createdAt} />
          </p>
        </div>
        {!isUnread && (
          <Button
            aria-labelledby={`${markUnreadId} ${titleId}`}
            className="shrink-0"
            id={markUnreadId}
            isPending={markUnread.isPending}
            onPress={() =>
              // 押したボタンがなくなるため、行が残れば、同じ通知のリンクへフォーカスを移す。
              markUnread.mutate(undefined, {
                onSuccess: onLeave ?? (() => rowRef.current?.querySelector("a")?.focus()),
              })
            }
            size="sm"
            variant="ghost"
          >
            {messages.markUnread}
          </Button>
        )}
      </div>
      {markUnread.error && <FailureNotice error={markUnread.error} />}
    </li>
  );
}
