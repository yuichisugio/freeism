import { Button, Chip } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import type {
  NotificationDetail,
  NotificationReadState,
} from "../../../shared/contracts/notifications.ts";
import { apiPath } from "../../api/api-client.ts";
import { Amount } from "../../components/amount.tsx";
import { ButtonLink } from "../../components/app-link.tsx";
import { BackLink } from "../../components/back-link.tsx";
import { ConfirmDialog } from "../../components/confirm-dialog.tsx";
import { DateTime } from "../../components/date-time.tsx";
import { FailureNotice } from "../../components/failure-notice.tsx";
import {
  AnnouncementBody,
  useLocalizedContent,
} from "../../components/notifications/announcement-text.tsx";
import { NotificationTitle } from "../../components/notifications/notification-title.tsx";
import { PageHeading, SummaryList } from "../../components/panel.tsx";
import { Loading, QueryResult } from "../../components/query-result.tsx";
import { formatNumber } from "../../i18n/format.ts";
import { useMessages } from "../../i18n/language.ts";
import { notificationMessages } from "../../i18n/messages/notification-messages.ts";
import { useApiMutation } from "../../query/api-mutation.ts";
import { dataQuery } from "../../query/api-query.ts";

export const Route = createFileRoute("/notifications/$notificationId")({
  staticData: { access: "user", navigationPath: "/notifications" },
  // 既読にし直さない期間を、1つの通知の表示ごとに分ける。
  remountDeps: ({ params }) => params,
  component: NotificationScreen,
});

/**
 * 通知の詳細。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知の閲覧と保存
 */
function NotificationScreen() {
  const messages = useMessages(notificationMessages);
  const { notificationId } = Route.useParams();
  const path = apiPath`/me/notifications/${notificationId}`;
  const notification = useQuery({
    ...dataQuery<NotificationDetail>("session", path),
    // 開き直したときに、前の既読状態で既読にするかを決めないように、画面を離れたら捨てる。
    gcTime: 0,
  });
  const remove = useApiMutation(() => ({ method: "DELETE", path }));
  const navigate = Route.useNavigate();

  // 一覧へ移るまでの間に取り直す、削除した通知の失敗を表示しない。
  if (remove.isSuccess) return <Loading />;
  return (
    <div className="mx-auto max-w-160">
      <BackLink href="/notifications">{messages.title}</BackLink>
      <QueryResult query={notification}>
        {(data) => (
          <NotificationContent
            notification={data}
            onRemove={() =>
              remove.mutate(undefined, {
                onSuccess: () =>
                  void navigate({ to: "/notifications", search: { deleted: "1" }, replace: true }),
              })
            }
            onRemoveCancel={remove.reset}
            path={path}
            removal={remove}
          />
        )}
      </QueryResult>
    </div>
  );
}

function NotificationContent({
  notification,
  path,
  removal,
  onRemove,
  onRemoveCancel,
}: {
  notification: NotificationDetail;
  path: string;
  removal: { error: Error | null; isPending: boolean };
  onRemove: () => void;
  onRemoveCancel: () => void;
}) {
  const messages = useMessages(notificationMessages);
  const { notificationType, createdAt } = notification;
  const localize = useLocalizedContent();
  const content = notification.content && localize(notification.content);
  const link = useRelatedLink(notification);
  const { isRead, markUnread, isPending, error } = useReadState(notification, path);
  const [isRemoving, setIsRemoving] = useState(false);

  return (
    <>
      <PageHeading>
        <NotificationTitle notification={notification} />
      </PageHeading>
      <div className="grid gap-5">
        <div className="text-muted flex flex-wrap items-center gap-2">
          {!isRead && <Chip>{messages.unread}</Chip>}
          <span>{messages.types[notificationType]}</span>
          <DateTime value={createdAt} />
        </div>
        {content && <AnnouncementBody body={content.value.body} language={content.language} />}
        {notificationType === "AUCTION_CANCELLED" && <p>{messages.notSettled}</p>}
        <NotificationValues notification={notification} />
        {error && <FailureNotice error={error} />}
        <div className="flex flex-wrap gap-2">
          {link && <ButtonLink href={link.href}>{link.label}</ButtonLink>}
          {isRead && (
            <Button isPending={isPending} onPress={markUnread} variant="ghost">
              {messages.markUnread}
            </Button>
          )}
          <Button onPress={() => setIsRemoving(true)} variant="danger-soft">
            {messages.remove}
          </Button>
        </div>
      </div>
      <ConfirmDialog
        confirmLabel={messages.remove}
        isOpen={isRemoving}
        isPending={removal.isPending}
        onCancel={() => {
          setIsRemoving(false);
          onRemoveCancel();
        }}
        onConfirm={onRemove}
        title={messages.removal.title}
      >
        <p>{messages.removal.description}</p>
        {removal.error && <FailureNotice error={removal.error} />}
      </ConfirmDialog>
    </>
  );
}

// --------------------------------------------------

/** 通知の種類ごとの、価格と数量。 */
function NotificationValues({
  notification: { notificationType, detail },
}: {
  notification: NotificationDetail;
}) {
  const messages = useMessages(notificationMessages);
  const { currentPrice, quantity, unitPrice } = detail ?? {};
  if (currentPrice !== undefined) {
    return (
      <SummaryList
        items={[{ term: messages.currentPrice, detail: <Amount value={currentPrice} /> }]}
      />
    );
  }
  if (quantity === undefined || unitPrice === undefined) return null;
  const labels = notificationType === "AUCTION_WON" ? messages.won : messages.bought;
  return (
    <SummaryList
      items={[
        { term: labels.quantity, detail: formatNumber(quantity) },
        { term: labels.unitPrice, detail: <Amount value={unitPrice} /> },
      ]}
    />
  );
}

/** 通知の対象の画面への導線。閲覧の権限は、移動先の画面が確かめる。 */
function useRelatedLink({ notificationType, target }: NotificationDetail) {
  const messages = useMessages(notificationMessages);
  if (target?.settlementId) {
    const labels: Partial<Record<typeof notificationType, string>> = {
      AUCTION_WON: messages.openClaim,
      BUY_NOW_SETTLED: messages.openClaim,
      REVIEW_RECEIVED: messages.openReview,
    };
    return {
      href: `/settlements/${encodeURIComponent(target.settlementId)}`,
      label: labels[notificationType] ?? messages.openSettlement,
    };
  }
  if (target?.auctionId) {
    return {
      href: `/auctions/${encodeURIComponent(target.auctionId)}`,
      label: messages.openAuction,
    };
  }
  return target && { href: "/settings/points-connection", label: messages.openPointsConnection };
}

/**
 * 開いたときに既読にし、本人の操作で未読に戻す。
 * 未読に戻した後に取得し直しても、同じ表示の間は既読にし直さない。
 */
function useReadState({ readAt }: NotificationDetail, path: string) {
  const { mutate, variables, isPending, error } = useApiMutation<boolean, NotificationReadState>(
    (read) => ({ method: "PATCH", path, body: { read } }),
  );
  const isOpened = useRef(false);
  useEffect(() => {
    if (isOpened.current) return;
    isOpened.current = true;
    if (readAt === null) mutate(true);
  }, [mutate, readAt]);

  return {
    // 取得し直すまでの間も、変更した後の状態を示す。
    isRead: error || variables === undefined ? readAt !== null : variables,
    markUnread: () => mutate(false),
    isPending: isPending && variables === false,
    error,
  };
}
