import { useRouter } from "@tanstack/react-router";
import { Button } from "@heroui/react";
import { type ReactNode, useEffect } from "react";

import { useLogin } from "../../auth/login-modal.tsx";
import { useReturnPathCleanup } from "../../auth/return-path.ts";
import { useViewer } from "../../auth/viewer.tsx";
import { useMessages } from "../../i18n/language.ts";
import { authMessages } from "../../i18n/messages/auth-messages.ts";
import { layoutMessages } from "../../i18n/messages/layout-messages.ts";
import { useUnreadCountRefresh } from "../../query/notifications.ts";
import { AppLink } from "../app-link.tsx";
import { LoadFailure } from "../failure-notice.tsx";
import { Notice } from "../notice.tsx";
import { EmptyMessage, Loading } from "../query-result.tsx";
import { Header, ProcedureHeader } from "./header.tsx";
import { useIsCurrentPath, useScreenSettings } from "./navigation.ts";

/** 退会済みの本人が、公開プロフィールを再開する画面。 */
export const REOPEN_PATH = "/account/reopen";

const MAIN_ID = "main";

/**
 * 全画面の枠。ヘッダー・本文・フッターを並べる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#アクセシビリティ
 */
export function AppFrame({ children }: { children: ReactNode }) {
  const messages = useMessages(layoutMessages);
  const { frame } = useScreenSettings();
  useReturnPathCleanup();
  useUnreadCountRefresh();

  return (
    <div className="flex min-h-dvh flex-col">
      <a
        className="bg-accent text-accent-foreground fixed top-2 left-2 z-20 -translate-y-20 rounded-xl px-4 py-2 focus:translate-y-0"
        href={`#${MAIN_ID}`}
      >
        {messages.skipToContent}
      </a>
      {frame === "procedure" ? <ProcedureHeader /> : <Header />}
      <main
        className="mx-auto w-full max-w-310 flex-1 px-4 pt-5 pb-9 wide:px-8 wide:pt-7 wide:pb-14"
        id={MAIN_ID}
        tabIndex={-1}
      >
        <ScreenAccess>{children}</ScreenAccess>
      </main>
      <Footer />
    </div>
  );
}

// --------------------------------------------------

/**
 * 画面を使える人かを確かめて、使えなければ案内を表示する。
 * 権限はAPIが判定し、ここでは使えない画面のAPIを呼ばないようにする。
 */
function ScreenAccess({ children }: { children: ReactNode }) {
  const messages = useMessages(authMessages);
  const viewer = useViewer();
  const { access } = useScreenSettings();
  const isCurrentPath = useIsCurrentPath();
  const openLogin = useLogin();
  const router = useRouter();

  const isForOpenAccount =
    (access !== undefined || isCurrentPath("/")) && !isCurrentPath(REOPEN_PATH);
  const mustReopen = viewer.status === "user" && viewer.user.isClosed && isForOpenAccount;
  useEffect(() => {
    if (mustReopen) void router.navigate({ href: REOPEN_PATH, replace: true, ignoreBlocker: true });
  }, [mustReopen, router]);

  if (mustReopen) return <Loading />;
  if (!access) return children;
  switch (viewer.status) {
    case "loading":
      return <Loading />;
    case "failed":
      return (
        <LoadFailure
          error={viewer.error}
          isReloading={viewer.isReloading}
          onReload={viewer.reload}
        />
      );
    case "guest":
      return (
        <EmptyMessage>
          <p>{messages.loginRequired}</p>
          <Button onPress={() => openLogin()}>{messages.login}</Button>
        </EmptyMessage>
      );
    case "user":
      return access === "admin" && !viewer.user.isAppAdmin ? (
        <Notice status="danger">{messages.permissionRequired}</Notice>
      ) : (
        children
      );
  }
}

function Footer() {
  const messages = useMessages(layoutMessages);
  const isCurrentPath = useIsCurrentPath();
  const links = [
    { href: "/help", label: messages.help },
    { href: "/terms", label: messages.terms },
    { href: "/privacy", label: messages.privacy },
    { href: "/licenses", label: messages.licenses },
  ];
  return (
    <footer className="border-separator border-t">
      <ul className="mx-auto flex max-w-310 flex-wrap gap-x-5 gap-y-1.5 px-4 py-4 text-[13px] wide:px-8">
        {links.map(({ href, label }) => (
          <li key={href}>
            <AppLink
              aria-current={isCurrentPath(href) ? "page" : undefined}
              className="text-muted aria-[current=page]:text-foreground aria-[current=page]:font-semibold"
              href={href}
            >
              {label}
            </AppLink>
          </li>
        ))}
      </ul>
    </footer>
  );
}
