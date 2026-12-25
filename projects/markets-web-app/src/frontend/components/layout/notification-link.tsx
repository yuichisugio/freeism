import { Bell } from "lucide-react";

import { useMessages } from "../../i18n/language.ts";
import { layoutMessages } from "../../i18n/messages/layout-messages.ts";
import { useUnreadCount } from "../../query/notifications.ts";
import { ButtonLink } from "../app-link.tsx";
import { useIsCurrentPath } from "./navigation.ts";

/** 未読件数。99件を超えると`99+`と示す。読み上げでは、入口の名前に含める。 */
export function UnreadBadge({ count, className = "" }: { count: number; className?: string }) {
  if (count === 0) return null;
  return (
    <span
      aria-hidden="true"
      className={`bg-danger text-danger-foreground min-w-4.5 rounded-full px-1 text-center text-[11px] leading-4.5 font-medium tabular-nums ${className}`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

/** ヘッダーの、通知の一覧への入口。 */
export function NotificationLink() {
  const messages = useMessages(layoutMessages);
  const isCurrent = useIsCurrentPath()("/notifications");
  const unreadCount = useUnreadCount();
  return (
    <ButtonLink
      aria-current={isCurrent ? "page" : undefined}
      aria-label={messages.notifications(unreadCount)}
      className="aria-[current=page]:bg-default relative size-11 wide:size-9"
      href="/notifications"
      isIconOnly
      variant="ghost"
    >
      <Bell aria-hidden="true" />
      <UnreadBadge
        className="absolute top-0 right-0 wide:-top-1 wide:right-auto wide:left-1/2"
        count={unreadCount}
      />
    </ButtonLink>
  );
}
