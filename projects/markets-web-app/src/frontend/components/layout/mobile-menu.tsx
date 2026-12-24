import { Button, Modal } from "@heroui/react";
import { useSearch } from "@tanstack/react-router";
import { Menu } from "lucide-react";
import { useState } from "react";

import { useLogin } from "../../auth/login-modal.tsx";
import { useViewer } from "../../auth/viewer.tsx";
import { useMessages } from "../../i18n/language.ts";
import { authMessages } from "../../i18n/messages/auth-messages.ts";
import { layoutMessages } from "../../i18n/messages/layout-messages.ts";
import { useUnreadCount } from "../../query/notifications.ts";
import { AppLink } from "../app-link.tsx";
import { AccountMenu } from "./account-menu.tsx";
import { LanguageButton } from "./language-button.tsx";
import { useIsCurrentPath } from "./navigation.ts";
import { UnreadBadge } from "./notification-link.tsx";

/** ウォッチリストのオークション。一覧の画面を、絞り込んだ状態で開く。 */
const WATCHLIST_PATH = "/auctions?watched=true";

/**
 * スマートフォンの幅で、画面いっぱいに開くメニュー。
 * 項目を選ぶか、閉じるボタンかEscapeで閉じる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 */
export function MobileMenu() {
  const messages = useMessages(layoutMessages);
  const [isOpen, setIsOpen] = useState(false);
  return (
    <Modal isOpen={isOpen} onOpenChange={setIsOpen}>
      <Button
        aria-label={messages.openMenu}
        className="size-11 wide:hidden"
        isIconOnly
        variant="ghost"
      >
        <Menu aria-hidden="true" />
      </Button>
      <Modal.Backdrop>
        <Modal.Container size="full">
          <Modal.Dialog className="bg-background px-4 pt-3 pb-6">
            <Modal.CloseTrigger aria-label={messages.closeMenu} className="size-11" />
            <Modal.Header className="min-h-11 justify-center">
              <Modal.Heading>Freeism Markets</Modal.Heading>
            </Modal.Header>
            <Modal.Body className="text-foreground">
              <MenuContent onLeave={() => setIsOpen(false)} />
            </Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

// --------------------------------------------------

function MenuContent({ onLeave }: { onLeave: () => void }) {
  const messages = useMessages(layoutMessages);
  const viewer = useViewer();
  const unreadCount = useUnreadCount();
  const openLogin = useLogin();
  const isCurrentPath = useIsCurrentPath();
  const { login } = useMessages(authMessages);
  const isWatchlist = useSearch({
    strict: false,
    select: (search) => "watched" in search && search.watched === true,
  });

  const isLoggedIn = viewer.status === "user";
  const links = [
    ...(isLoggedIn
      ? [
          { href: "/notifications", label: messages.notifications(0), unreadCount },
          { href: "/", label: messages.home },
        ]
      : []),
    { href: "/auctions", label: messages.searchAuctions },
    ...(isLoggedIn
      ? [
          { href: "/auctions/new", label: messages.createAuction },
          { href: "/me/histories/created", label: messages.createdHistory },
          { href: "/me/histories/bids", label: messages.bidHistory },
          { href: "/me/histories/settlements", label: messages.settlementHistory },
          { href: WATCHLIST_PATH, label: messages.watchlist },
          { href: "/claims/verify", label: messages.claimVerification },
          { href: "/settings", label: messages.settings },
        ]
      : []),
    { href: "/docs", label: messages.docs },
  ];
  /** 一覧とウォッチリストは同じ画面のため、絞り込みで見分ける。 */
  const isCurrent = (href: string) =>
    href === WATCHLIST_PATH
      ? isCurrentPath("/auctions") && isWatchlist
      : isCurrentPath(href) && !(href === "/auctions" && isWatchlist);

  return (
    <div className="grid gap-4">
      {viewer.status === "guest" && (
        <Button
          fullWidth
          onPress={() => {
            onLeave();
            openLogin();
          }}
          size="lg"
        >
          {login}
        </Button>
      )}
      <nav aria-label={messages.siteNavigation} className="grid">
        {links.map(({ href, label, unreadCount: count = 0 }) => (
          <AppLink
            aria-current={isCurrent(href) ? "page" : undefined}
            aria-label={count > 0 ? messages.notifications(count) : undefined}
            className="aria-[current=page]:bg-default flex min-h-11 items-center gap-2 rounded-lg px-3 text-base hover:no-underline aria-[current=page]:font-semibold"
            href={href}
            key={href}
            onPress={onLeave}
          >
            {label}
            <UnreadBadge count={count} />
          </AppLink>
        ))}
      </nav>
      <div className="border-separator grid justify-items-start gap-1 border-t pt-4">
        <LanguageButton className="h-11 px-3 text-base" />
        {isLoggedIn && (
          <AccountMenu
            className="h-11 max-w-full px-3 text-base"
            onLeave={onLeave}
            user={viewer.user}
          />
        )}
      </div>
    </div>
  );
}
