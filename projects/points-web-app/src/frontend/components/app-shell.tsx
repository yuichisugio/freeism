import { Badge, buttonVariants, Button, Kbd } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useHydrated, useLocation } from "@tanstack/react-router";
import { Bell, BookOpen, Languages, LogIn, Search } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { useReloadOnUserChange } from "../auth/accounts";
import { useSessionUser } from "../auth/session-user";
import { changeLanguage, useLanguage } from "../i18n/language";
import { formatMessage, useMessages } from "../i18n/messages";
import {
  notificationsQueryOptions,
  useUnreadNotificationCount,
} from "../query/notification-queries";
import { AccountMenu } from "./account-menu";
import { CommandDialog, useCommandShortcut, useOpenOnCommandShortcut } from "./command-dialog";
import { LoginDialogProvider, useOpenLogin } from "./login-dialog";
import { MAIN_CONTENT_ID } from "./page-layout";
import { UnsavedChangesProvider } from "./unsaved-changes";

/**
 * ヘッダーのリンクの見た目。
 */
const HEADER_LINK_CLASS = buttonVariants({ variant: "ghost", size: "sm" });

/**
 * 全画面に共通する枠。
 * 未保存の入力の確認とログインの画面を全画面で1つ持ち、ヘッダー・本文・フッターを縦に並べる。
 * ほかのタブで本人が変わったら、画面全体を読み込み直す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 * @see ./app-shell.test.tsx
 */
export function AppShell({ children }: Readonly<{ children: ReactNode }>) {
  useReloadOnUserChange();
  return (
    <UnsavedChangesProvider>
      <LoginDialogProvider>
        <div className="flex min-h-dvh flex-col">
          <AppHeader />
          <div className="flex-1">{children}</div>
          <AppFooter />
        </div>
      </LoginDialogProvider>
    </UnsavedChangesProvider>
  );
}

/**
 * 共通のヘッダー。
 * ホーム・検索・ドキュメント・言語の切替と、ログインまたは通知（未読の総数）とアカウントのメニューを置く。
 * 検索は、ボタンかCommand+K（Mac）・Ctrl+Kで、検索と移動のダイアログを開く。
 * スマートフォンの幅では折り返して表示する。
 * 本文へ移るリンクは、URLのハッシュを変えずに本文へフォーカスを移し、画面の移動として未保存の入力の確認を出さない。
 * SPAのシェルは`/`の画面として作り、ほかのURLにも同じHTMLを返す。
 * hydrationは属性の違いを直さないため、ホームのリンクはhydrationの後に作り直し、今のURLで現在のページかを示す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 * @see ../../shared/test/e2e/public-pages.test.ts
 */
function AppHeader() {
  const messages = useMessages();
  const isHydrated = useHydrated();
  const language = useLanguage();
  const openLogin = useOpenLogin();
  const user = useSessionUser();
  const otherLanguage = language === "ja" ? "en" : "ja";
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  useOpenOnCommandShortcut(setIsSearchOpen);
  const shortcut = useCommandShortcut();

  return (
    <header className="border-b border-separator">
      <a
        href={`#${MAIN_CONTENT_ID}`}
        className="sr-only focus:not-sr-only focus:absolute focus:p-2"
        onClick={(event) => {
          event.preventDefault();
          // セッションの確定を待つ間は、本文の要素がない。
          document.getElementById(MAIN_CONTENT_ID)?.focus();
        }}
      >
        {messages.header.skipToContent}
      </a>
      <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-2 p-2">
        <Link
          key={isHydrated ? "hydrated" : "shell"}
          to="/"
          aria-label={messages.header.home}
          className="mr-auto font-bold"
        >
          Freeism Points
        </Link>
        <nav aria-label={messages.header.navigation} className="flex flex-wrap items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            aria-keyshortcuts={shortcut.ariaKeyShortcuts}
            onPress={() => setIsSearchOpen(true)}
          >
            <Search aria-hidden="true" size={16} />
            {messages.header.search}
            {/* 読み上げには`aria-keyshortcuts`で伝えるため、表示だけにする。 */}
            <Kbd aria-hidden="true" className="hidden sm:inline-flex">
              {shortcut.label}
            </Kbd>
          </Button>
          <Link to="/docs" className={HEADER_LINK_CLASS}>
            <BookOpen aria-hidden="true" size={16} />
            {messages.staticPages.docs}
          </Link>
          <Button variant="ghost" size="sm" onPress={() => changeLanguage(otherLanguage)}>
            <Languages aria-hidden="true" size={16} />
            <span lang={otherLanguage}>{messages.header.otherLanguage}</span>
          </Button>
          {user ? (
            <>
              <NotificationBell />
              <AccountMenu user={user} />
            </>
          ) : (
            user === null && (
              <Button size="sm" onPress={() => openLogin("signIn")}>
                <LogIn aria-hidden="true" size={16} />
                {messages.header.login}
              </Button>
            )
          )}
        </nav>
      </div>
      <CommandDialog isOpen={isSearchOpen} onOpenChange={setIsSearchOpen} />
    </header>
  );
}

/**
 * 未読の総数の表示の上限。
 * 上限を超える数は、上限に`+`を付けて示す。
 */
const UNREAD_DISPLAY_LIMIT = 99;

/**
 * ヘッダーの通知の入口（ベル）。
 * ログイン中の本人の未読の総数を、ベルに重ねて表示し、入口の名前にも含めて読み上げさせる。
 * 未読の総数は、画面を移るたびに、30秒の`staleTime`を過ぎていれば取得し直す。
 * タブへ戻ったときと確定の後は、TanStack Queryの標準の再取得に任せる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通知の閲覧と保存
 * @see ./app-shell.test.tsx
 */
function NotificationBell() {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const pathname = useLocation({ select: (location) => location.pathname });
  const unreadCount = useUnreadNotificationCount() ?? 0;
  useEffect(() => {
    void queryClient.prefetchQuery(notificationsQueryOptions({}));
  }, [pathname, queryClient]);
  return (
    <Link
      to="/notifications"
      aria-label={
        unreadCount === 0
          ? messages.header.notifications
          : formatMessage(messages.header.notificationsWithUnread, { count: unreadCount })
      }
      className={buttonVariants({ variant: "ghost", size: "sm", isIconOnly: true })}
    >
      <Badge.Anchor>
        <Bell aria-hidden="true" size={16} />
        {unreadCount > 0 && (
          <Badge aria-hidden="true" color="danger" size="sm">
            {unreadCount > UNREAD_DISPLAY_LIMIT ? `${UNREAD_DISPLAY_LIMIT}+` : unreadCount}
          </Badge>
        )}
      </Badge.Anchor>
    </Link>
  );
}

/**
 * 共通のフッター。
 * 利用規約・プライバシーポリシー・OSSライセンスへのリンクを置く。
 */
function AppFooter() {
  const messages = useMessages();
  return (
    <footer className="border-t border-separator">
      <nav
        aria-label={messages.footer.navigation}
        className="mx-auto flex max-w-5xl flex-wrap gap-4 p-4 text-sm"
      >
        <Link to="/terms" className="underline">
          {messages.staticPages.terms}
        </Link>
        <Link to="/privacy" className="underline">
          {messages.staticPages.privacy}
        </Link>
        <Link to="/licenses" className="underline">
          {messages.staticPages.licenses}
        </Link>
      </nav>
    </footer>
  );
}
