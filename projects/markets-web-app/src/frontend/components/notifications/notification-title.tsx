import type { Notification } from "../../../shared/contracts/notifications.ts";
import { useMessages } from "../../i18n/language.ts";
import { notificationMessages } from "../../i18n/messages/notification-messages.ts";
import { useLocalizedContent } from "./announcement-text.tsx";

/** 通知のタイトル。自動通知では、対象の現在の名前を入れて組み立てる。 */
export function NotificationTitle({
  notification: { notificationType, title, detail },
}: {
  notification: Pick<Notification, "notificationType" | "title" | "detail">;
}) {
  const { titles } = useMessages(notificationMessages);
  const localize = useLocalizedContent();
  if (notificationType === "ANNOUNCEMENT") {
    const { language, value } = localize(title ?? {});
    return <span lang={language}>{value}</span>;
  }
  const { before, after } = titles[notificationType];
  return (
    <>
      {before}
      <bdi>{detail?.auctionTitle ?? detail?.providerDisplayName}</bdi>
      {after}
    </>
  );
}
