import { Button, buttonVariants, Card } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, linkOptions, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import type {
  MyNotificationDetail,
  NotificationReadChange,
  NotificationTarget,
} from "../../../shared/contracts/notifications";
import type { SuccessBody } from "../../../shared/contracts/success-body";
import { isResourceNotFound, requestApi } from "../../api/api-client";
import { DeltaAmount } from "../../components/amount";
import { ConfirmActionButton } from "../../components/confirm-action-button";
import { CompletionNotice, FormActions } from "../../components/confirmation-panel";
import { LoadState } from "../../components/load-state";
import { NotFoundPage } from "../../components/not-found-page";
import {
  AnnouncementBody,
  notificationSourceText,
  notificationTargetName,
  notificationTitle,
  pickLanguage,
  ReadStateChip,
} from "../../components/notification-display";
import { PageLayout } from "../../components/page-layout";
import { ProblemMessage } from "../../components/problem-message";
import { Row, RowList } from "../../components/row-list";
import { SignInGate } from "../../components/sign-in-gate";
import { FieldList, ProfileSection } from "../../components/target-display";
import { TargetMark } from "../../components/target-mark";
import { formatDateTime } from "../../i18n/format";
import { useLanguage } from "../../i18n/language";
import { type Messages, useMessages } from "../../i18n/messages";
import { API_QUERY_KEY_ROOT, apiQueryOptions } from "../../query/api-query";

/**
 * 関連する画面へのリンクの見た目。
 */
const RELATED_LINK_CLASS = buttonVariants({ variant: "outline" });

export const Route = createFileRoute("/notifications/$notificationId")({
  component: NotificationPage,
});

/**
 * 通知の詳細の画面。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知の閲覧と保存
 * @see ./notification.test.tsx
 */
function NotificationPage() {
  const messages = useMessages();
  return (
    <SignInGate title={messages.pageTitles.notification}>
      {() => <NotificationDetailView />}
    </SignInGate>
  );
}

/**
 * ログイン中の本人の通知の詳細。
 * 本文（お知らせの本文、ポイントの結果の評価軸ごとの増減）と、本人が開ける関連画面への導線を表示する。
 * 未読の通知は、開いたときに既読にする。
 * 既読の通知は未読に戻せ、削除は確認してから送り、一覧へ戻る。
 * 他人の通知と存在しない通知は、見つからない画面にする。
 */
function NotificationDetailView() {
  const messages = useMessages();
  const language = useLanguage();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { notificationId } = Route.useParams();
  const path = `/me/notifications/${encodeURIComponent(notificationId)}`;
  const notification = useQuery(
    apiQueryOptions<SuccessBody<MyNotificationDetail>>({ path, access: "session" }),
  );
  const [markedUnread, setMarkedUnread] = useState(false);
  const changeRead = useMutation({
    mutationFn: (read: boolean) =>
      requestApi<SuccessBody<NotificationReadChange>>(path, { method: "PATCH", body: { read } }),
    onSuccess: (_result, read) => {
      setMarkedUnread(!read);
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  const remove = useMutation({
    mutationFn: () => requestApi<void>(path, { method: "DELETE" }),
    onSuccess: async () => {
      // 削除した通知を取得し直さないよう、取得し直す前に一覧へ移る。
      await navigate({ to: "/notifications", search: { deleted: true } });
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  // 開いたときに未読だった通知だけを、1回だけ既読にする。
  // 未読に戻した後に取得し直しても、同じ画面では既読にし直さない。
  const readAt = notification.data?.data.readAt;
  const { mutate: markRead } = changeRead;
  const hasCheckedOpened = useRef(false);
  useEffect(() => {
    if (readAt === undefined || hasCheckedOpened.current) return;
    hasCheckedOpened.current = true;
    if (readAt === null) markRead(true);
  }, [readAt, markRead]);

  if (isResourceNotFound(notification.error)) return <NotFoundPage />;
  const data = notification.data?.data;
  return (
    <PageLayout
      width="reading"
      back={{
        link: linkOptions({ to: "/notifications" }),
        label: messages.pageTitles.notifications,
      }}
      title={
        data === undefined
          ? messages.pageTitles.notification
          : notificationTitle(data, messages, language)
      }
      badges={data && <ReadStateChip readAt={data.readAt} />}
    >
      {markedUnread && <CompletionNotice title={messages.notifications.markedUnread} />}
      <LoadState query={notification}>
        {({ data: detail }) => (
          <>
            <Card>
              <FieldList
                fields={[
                  [
                    messages.notifications.type,
                    messages.notifications.typeLabels[detail.notificationType],
                  ],
                  [messages.notifications.source, notificationSourceText(detail.targets, messages)],
                  [messages.notifications.receivedAt, formatDateTime(detail.createdAt)],
                ]}
              />
            </Card>
            <NotificationBody notification={detail} />
            <RelatedLinks notification={detail} />
            <FormActions>
              {detail.readAt !== null && (
                <Button
                  variant="ghost"
                  isPending={changeRead.isPending}
                  onPress={() => changeRead.mutate(false)}
                >
                  {messages.notifications.markUnread}
                </Button>
              )}
              <ConfirmActionButton
                label={messages.notifications.delete}
                triggerLabel={messages.notifications.delete}
                title={messages.notifications.deleteTitle}
                description={messages.notifications.deleteDescription}
                isPending={remove.isPending}
                onConfirm={() => remove.mutate()}
              />
            </FormActions>
            {changeRead.isError && <ProblemMessage error={changeRead.error} />}
            {remove.isError && <ProblemMessage error={remove.error} />}
          </>
        )}
      </LoadState>
    </PageLayout>
  );
}

/**
 * 通知の本文。
 * お知らせは選択中の言語の本文、ポイントの結果は評価軸ごとの増減を示す。
 * 管理者と状態の変更は、タイトルが内容を示すため本文を持たない。
 */
function NotificationBody({ notification }: Readonly<{ notification: MyNotificationDetail }>) {
  const messages = useMessages();
  const language = useLanguage();
  if (notification.notificationType === "ANNOUNCEMENT") {
    const content =
      notification.content === null ? undefined : pickLanguage(notification.content, language);
    return content === undefined ? null : <AnnouncementBody text={content.body} />;
  }
  if (notification.notificationType !== "POINT_RESULT") return null;
  const targetsById = new Map(notification.targets.map((target) => [target.id, target]));
  return (
    <ProfileSection title={messages.notifications.amounts}>
      <RowList label={messages.notifications.amounts}>
        {Object.entries(notification.detail.amounts).map(([evaluationCriterionId, amount]) => {
          const name = notificationTargetName(
            targetsById.get(evaluationCriterionId) ?? {
              type: "EVALUATION_CRITERION",
              id: evaluationCriterionId,
              name: null,
            },
            messages,
          );
          return (
            <Row
              key={evaluationCriterionId}
              mark={<TargetMark type="criterion" id={evaluationCriterionId} name={name} />}
              end={<DeltaAmount value={amount} />}
            >
              {name}
            </Row>
          );
        })}
      </RowList>
    </ProfileSection>
  );
}

/**
 * 通知から開ける関連画面への導線。
 * 名前を閲覧できた対象への導線を置き、ポイントの結果は本人の履歴、管理者の変更は管理対象の一覧への導線も置く。
 * 削除された対象への導線は置かない。
 * 開いた先の画面が、現在の権限と公開範囲を確かめる。
 */
function RelatedLinks({ notification }: Readonly<{ notification: MyNotificationDetail }>) {
  const messages = useMessages();
  const isDeleted =
    notification.notificationType === "TARGET_STATUS_CHANGE" &&
    notification.detail.status === "DELETED";
  const links = [
    ...(isDeleted
      ? []
      : notification.targets.flatMap((target) =>
          targetLinksOf(target, notification.notificationType, messages),
        )),
    ...(notification.notificationType === "POINT_RESULT"
      ? [
          <Link
            key="points"
            to="/settings/points"
            search={{ tab: "history" }}
            className={RELATED_LINK_CLASS}
          >
            {messages.pageTitles.history}
          </Link>,
        ]
      : []),
    ...(notification.notificationType === "ADMIN_ROLE_CHANGE"
      ? [
          <Link key="managed" to="/settings/managed" className={RELATED_LINK_CLASS}>
            {messages.pageTitles.managed}
          </Link>,
        ]
      : []),
  ];
  if (links.length === 0) return null;
  return (
    <ProfileSection title={messages.notifications.related}>
      <ul className="flex flex-wrap gap-2">
        {links.map((link) => (
          <li key={link.key}>{link}</li>
        ))}
      </ul>
    </ProfileSection>
  );
}

/**
 * 通知の対象への導線を返す。
 * 管理者の変更の評価軸・パッケージは、非公開でも開ける管理画面へ移り、ほかの通知はプロフィールへ移る。
 * OAuthクライアントは開発者向けの画面へ移り、管理者の変更でなければ、同意した利用者のために許可したアプリの画面への導線も置く。
 * 名前を閲覧できなかった対象とアプリ全体には、導線を置かない。
 */
function targetLinksOf(
  target: NotificationTarget,
  notificationType: MyNotificationDetail["notificationType"],
  messages: Messages,
) {
  const { id, name } = target;
  if (id === null || name === null) return [];
  const isAdminRoleChange = notificationType === "ADMIN_ROLE_CHANGE";
  switch (target.type) {
    case "EVALUATION_CRITERION":
      return [
        <Link
          key={id}
          to={
            isAdminRoleChange
              ? "/criteria/$evaluationCriterionId/manage"
              : "/criteria/$evaluationCriterionId"
          }
          params={{ evaluationCriterionId: id }}
          className={RELATED_LINK_CLASS}
        >
          {name}
        </Link>,
      ];
    case "POINT_PACKAGE":
      return [
        <Link
          key={id}
          to={isAdminRoleChange ? "/package/$pointPackageId/manage" : "/package/$pointPackageId"}
          params={{ pointPackageId: id }}
          className={RELATED_LINK_CLASS}
        >
          {name}
        </Link>,
      ];
    case "OAUTH_CLIENT":
      return [
        <Link key={id} to="/settings/developer" className={RELATED_LINK_CLASS}>
          {name}
        </Link>,
        ...(isAdminRoleChange
          ? []
          : [
              <Link
                key={`${id}-consents`}
                to="/settings/oauth-consents"
                className={RELATED_LINK_CLASS}
              >
                {messages.pageTitles.oauthConsents}
              </Link>,
            ]),
      ];
    case "APP":
      return [];
  }
}
