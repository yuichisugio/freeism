import { buttonVariants, Button, Kbd } from "@heroui/react";
import { Link } from "@tanstack/react-router";
import { Bell, BookOpen, Languages, LogIn, Search } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useReloadOnUserChange } from "../auth/accounts";
import { useSessionUser } from "../auth/session-user";
import { changeLanguage, useLanguage } from "../i18n/language";
import { useMessages } from "../i18n/messages";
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
 * ホーム・検索・ドキュメント・言語の切替と、ログインまたは通知とアカウントのメニューを置く。
 * 検索は、ボタンかCommand+K（Mac）・Ctrl+Kで、検索と移動のダイアログを開く。
 * スマートフォンの幅では折り返して表示する。
 * 本文へ移るリンクは、URLのハッシュを変えずに本文へフォーカスを移し、画面の移動として未保存の入力の確認を出さない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
function AppHeader() {
  const messages = useMessages();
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
        <Link to="/" aria-label={messages.header.home} className="mr-auto font-bold">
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
              <Link
                to="/notifications"
                aria-label={messages.header.notifications}
                className={buttonVariants({ variant: "ghost", size: "sm", isIconOnly: true })}
              >
                <Bell aria-hidden="true" size={16} />
              </Link>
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
