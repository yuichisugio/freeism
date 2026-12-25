import { Button } from "@heroui/react";
import { BookOpen, Search } from "lucide-react";
import type { ReactNode } from "react";

import { useLogin } from "../../auth/login-modal.tsx";
import { useViewer } from "../../auth/viewer.tsx";
import { useMessages } from "../../i18n/language.ts";
import { authMessages } from "../../i18n/messages/auth-messages.ts";
import { layoutMessages } from "../../i18n/messages/layout-messages.ts";
import { AppLink, ButtonLink } from "../app-link.tsx";
import { AccountMenu } from "./account-menu.tsx";
import { LanguageButton } from "./language-button.tsx";
import { MobileMenu } from "./mobile-menu.tsx";
import { useIsCurrentPath } from "./navigation.ts";
import { NotificationLink } from "./notification-link.tsx";

const ICON_BUTTON = "size-11 wide:size-9";

/**
 * 全画面のヘッダー。
 * スマートフォンの幅では、メニューのボタン・ロゴ・検索と、ログインか通知だけを置く。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 */
export function Header() {
  const messages = useMessages(layoutMessages);
  const viewer = useViewer();
  const isCurrentPath = useIsCurrentPath();
  const user = viewer.status === "user" ? viewer.user : null;
  const isInHistories = HISTORY_PATHS.some(isCurrentPath);

  return (
    <HeaderBar className="max-wide:pl-2">
      <MobileMenu />
      <Brand />
      <nav aria-label={messages.siteNavigation} className="flex self-stretch max-wide:items-center">
        <ButtonLink
          aria-current={isCurrentPath("/auctions") ? "page" : undefined}
          aria-label={messages.searchAuctions}
          className={`${ICON_BUTTON} aria-[current=page]:bg-default wide:hidden`}
          href="/auctions"
          isIconOnly
          variant="ghost"
        >
          <Search aria-hidden="true" />
        </ButtonLink>
        <HeaderLink href="/auctions" isCurrent={isCurrentPath("/auctions")}>
          {messages.searchAuctions}
        </HeaderLink>
        {user && (
          <>
            <HeaderLink href="/auctions/new" isCurrent={isCurrentPath("/auctions/new")}>
              {messages.createAuction}
            </HeaderLink>
            <HeaderLink href="/me/histories/created" isCurrent={isInHistories}>
              {messages.histories}
            </HeaderLink>
          </>
        )}
        <HeaderLink href="/docs" isCurrent={isCurrentPath("/docs")}>
          {messages.docs}
        </HeaderLink>
      </nav>
      <div className="flex items-center gap-1 wide:ml-auto">
        {user && <NotificationLink />}
        <LanguageButton className={`${ICON_BUTTON} max-wide:hidden`} isIconOnly />
        {user && <AccountMenu className="max-w-60 max-wide:hidden" user={user} />}
        {viewer.status === "guest" && <LoginButton />}
      </div>
    </HeaderBar>
  );
}

/** アカウントの選択・再開と認証エラーの、手続きの画面のヘッダー。 */
export function ProcedureHeader() {
  const messages = useMessages(layoutMessages);
  const viewer = useViewer();
  return (
    <HeaderBar className="max-wide:pl-4">
      <Brand />
      <nav aria-label={messages.siteNavigation} className="ml-auto flex">
        <ButtonLink
          aria-label={messages.searchAuctions}
          className={ICON_BUTTON}
          href="/auctions"
          isIconOnly
          variant="ghost"
        >
          <Search aria-hidden="true" />
        </ButtonLink>
        <ButtonLink
          aria-label={messages.docs}
          className={ICON_BUTTON}
          href="/docs"
          isIconOnly
          variant="ghost"
        >
          <BookOpen aria-hidden="true" />
        </ButtonLink>
      </nav>
      <LanguageButton className={ICON_BUTTON} isIconOnly />
      {viewer.status === "guest" && <LoginButton />}
    </HeaderBar>
  );
}

/** 履歴の画面。ヘッダーでは1つの項目にまとめ、画面の中のタブで切り替える。 */
const HISTORY_PATHS = ["/me/histories/created", "/me/histories/bids", "/me/histories/settlements"];

// --------------------------------------------------

function HeaderBar({ className, children }: { className: string; children: ReactNode }) {
  return (
    <header className="bg-background border-separator sticky top-0 z-10 border-b">
      <div
        className={`mx-auto flex h-13 max-w-310 items-center gap-1 px-2 wide:h-15 wide:px-8 ${className}`}
      >
        {children}
      </div>
    </header>
  );
}

function Brand() {
  return (
    <AppLink
      className="mr-auto text-[15px] font-bold whitespace-nowrap hover:no-underline wide:mr-4"
      href="/"
    >
      Freeism Markets
    </AppLink>
  );
}

/** PCの幅で並べる、ヘッダーの項目。 */
function HeaderLink({
  href,
  isCurrent,
  children,
}: {
  href: string;
  isCurrent: boolean;
  children: string;
}) {
  return (
    <AppLink
      aria-current={isCurrent ? "page" : undefined}
      className="text-muted hover:text-foreground aria-[current=page]:text-foreground flex items-center border-y-2 border-transparent px-3 whitespace-nowrap hover:no-underline aria-[current=page]:border-b-current aria-[current=page]:font-semibold max-wide:hidden"
      href={href}
    >
      {children}
    </AppLink>
  );
}

function LoginButton() {
  const openLogin = useLogin();
  return (
    <Button className="ml-1" onPress={() => openLogin()}>
      {useMessages(authMessages).login}
    </Button>
  );
}
