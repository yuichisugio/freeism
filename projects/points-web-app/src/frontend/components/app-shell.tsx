import { buttonVariants, Button } from "@heroui/react";
import { Link, useHydrated, useLocation } from "@tanstack/react-router";
import { BookOpen, Languages, Search } from "lucide-react";
import { type ReactNode, useState } from "react";

import { useReloadOnUserChange } from "../auth/accounts";
import { useSessionUser } from "../auth/session-user";
import { changeLanguage, useOtherLanguage } from "../i18n/language";
import { useMessages } from "../i18n/messages";
import { CommandDialog, useCommandShortcut, useOpenOnCommandShortcut } from "./command-dialog";
import { LoginDialogProvider, useOpenLogin } from "./login-dialog";
import { MAIN_CONTENT_ID } from "./page-layout";
import { Sidebar } from "./sidebar";
import { UnsavedChangesProvider } from "./unsaved-changes";

/**
 * ログインや認可の手続きの画面。
 * 手続きに集中できるよう、ログイン中もサイドバーの代わりにヘッダーを置く。
 */
const PROCEDURE_PATH = /^\/(account|auth|login|oauth)(\/|$)/;

/**
 * 全画面に共通する枠。
 * 未保存の入力の確認とログインの画面を全画面で1つ持つ。
 * ほかのタブで本人が変わったら、画面全体を読み込み直す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 * @see ./app-shell.test.tsx
 */
export function AppShell({ children }: Readonly<{ children: ReactNode }>) {
  useReloadOnUserChange();
  return (
    <UnsavedChangesProvider>
      <LoginDialogProvider>
        <AppFrame>{children}</AppFrame>
      </LoginDialogProvider>
    </UnsavedChangesProvider>
  );
}

/**
 * 画面を移る枠と、本文と、フッター。
 * ログイン中はサイドバーを、未ログインと手続きの画面ではヘッダーを置く。
 * ログインの有無が確定するまでは、静的生成したHTMLと同じヘッダーを置く。
 * 枠が変わっても本文を作り直さないよう、本文は同じ位置に置く。
 * 検索と移動のダイアログは、枠のボタンのほか、Command+K（Mac）・Ctrl+Kで開く。
 */
function AppFrame({ children }: Readonly<{ children: ReactNode }>) {
  const user = useSessionUser();
  const isProcedure = useLocation({ select: ({ pathname }) => PROCEDURE_PATH.test(pathname) });
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  useOpenOnCommandShortcut(setIsSearchOpen);
  const openSearch = () => setIsSearchOpen(true);
  const sidebarUser = isProcedure ? null : user;
  return (
    <div
      data-frame={sidebarUser ? "sidebar" : "header"}
      className="flex min-h-dvh flex-col md:data-[frame=sidebar]:grid md:data-[frame=sidebar]:grid-cols-[15rem_minmax(0,1fr)]"
    >
      <SkipLink />
      {sidebarUser ? (
        <Sidebar user={sidebarUser} onSearch={openSearch} />
      ) : (
        <AppHeader canLogIn={user === null} onSearch={openSearch} />
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex-1">{children}</div>
        <AppFooter />
      </div>
      <CommandDialog isOpen={isSearchOpen} onOpenChange={setIsSearchOpen} />
    </div>
  );
}

/**
 * 本文へ移るリンク。
 * URLのハッシュを変えずに本文へフォーカスを移し、画面の移動として未保存の入力の確認を出さない。
 */
function SkipLink() {
  return (
    <a
      href={`#${MAIN_CONTENT_ID}`}
      className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-20 focus:rounded-3xl focus:bg-accent focus:px-3 focus:py-2 focus:text-accent-foreground"
      onClick={(event) => {
        event.preventDefault();
        // セッションの確定を待つ間は、本文の要素がない。
        document.getElementById(MAIN_CONTENT_ID)?.focus();
      }}
    >
      {useMessages().header.skipToContent}
    </a>
  );
}

/**
 * 未ログインと、手続きの画面のヘッダー。
 * ホーム・検索・ドキュメント・言語の切替と、ログインのボタンを置く。
 * SPAのシェルは`/`の画面として作り、ほかのURLにも同じHTMLを返す。
 * hydrationは属性の違いを直さないため、ホームのリンクはhydrationの後に作り直し、今のURLで現在のページかを示す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 * @see ../../shared/test/e2e/public-pages.test.ts
 */
function AppHeader({ canLogIn, onSearch }: Readonly<{ canLogIn: boolean; onSearch: () => void }>) {
  const messages = useMessages();
  const isHydrated = useHydrated();
  const openLogin = useOpenLogin();
  const otherLanguage = useOtherLanguage();
  const shortcut = useCommandShortcut();
  return (
    <header className="sticky top-0 z-10 flex h-13 items-center gap-1 border-b border-separator bg-background px-4 md:h-14 md:px-8">
      <Link
        key={isHydrated ? "hydrated" : "shell"}
        to="/"
        aria-label={messages.header.home}
        className="mr-auto text-[15px] font-bold whitespace-nowrap"
      >
        Freeism Points
      </Link>
      <nav aria-label={messages.header.navigation} className="flex items-center gap-1">
        <Button
          isIconOnly
          variant="ghost"
          aria-label={messages.header.search}
          aria-keyshortcuts={shortcut.ariaKeyShortcuts}
          onPress={onSearch}
        >
          <Search aria-hidden="true" />
        </Button>
        <Link
          to="/docs"
          aria-label={messages.staticPages.docs}
          className={buttonVariants({ variant: "ghost", isIconOnly: true })}
        >
          <BookOpen aria-hidden="true" />
        </Link>
        <Button
          isIconOnly
          variant="ghost"
          aria-label={messages.header.otherLanguage}
          lang={otherLanguage}
          onPress={() => changeLanguage(otherLanguage)}
        >
          <Languages aria-hidden="true" />
        </Button>
        {canLogIn && (
          <Button className="ml-2" onPress={() => openLogin("signIn")}>
            {messages.header.login}
          </Button>
        )}
      </nav>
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
        className="flex flex-wrap gap-x-5 gap-y-1.5 p-4 text-[13px] text-muted md:px-8"
      >
        <Link to="/terms" className="hover:text-foreground hover:underline">
          {messages.staticPages.terms}
        </Link>
        <Link to="/privacy" className="hover:text-foreground hover:underline">
          {messages.staticPages.privacy}
        </Link>
        <Link to="/licenses" className="hover:text-foreground hover:underline">
          {messages.staticPages.licenses}
        </Link>
      </nav>
    </footer>
  );
}
