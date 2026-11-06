import { linkOptions, useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { SessionUser } from "../auth/session-user";
import { type Messages, useMessages } from "../i18n/messages";
import { LinkTabs } from "./link-tabs";
import { PageLayout } from "./page-layout";
import { SignInGate } from "./sign-in-gate";

/**
 * 本人の設定の画面の一覧。
 * 設定の各画面の上に、画面を移るリンクのタブとして並べる。
 * 移動先はTanStack Routerの型の付いた指定とし、タブの選択の判定に`to`の経路を使う。
 */
const SETTINGS_PAGES = [
  {
    link: linkOptions({ to: "/settings" }),
    label: (messages: Messages) => messages.settings.profileTab,
  },
  {
    link: linkOptions({ to: "/settings/points" }),
    label: (messages: Messages) => messages.settings.pointsTab,
  },
  {
    link: linkOptions({ to: "/settings/auto-distribution" }),
    label: (messages: Messages) => messages.pageTitles.autoDistribution,
  },
  {
    link: linkOptions({ to: "/settings/exchange" }),
    label: (messages: Messages) => messages.pageTitles.exchange,
  },
  {
    link: linkOptions({ to: "/settings/transfer" }),
    label: (messages: Messages) => messages.pageTitles.transfer,
  },
  {
    link: linkOptions({ to: "/settings/connections" }),
    label: (messages: Messages) => messages.pageTitles.connections,
  },
  {
    link: linkOptions({ to: "/settings/login-methods" }),
    label: (messages: Messages) => messages.pageTitles.loginMethods,
  },
  {
    link: linkOptions({ to: "/settings/oauth-consents" }),
    label: (messages: Messages) => messages.pageTitles.oauthConsents,
  },
  {
    link: linkOptions({ to: "/settings/managed" }),
    label: (messages: Messages) => messages.pageTitles.managed,
  },
  {
    link: linkOptions({ to: "/settings/developer" }),
    label: (messages: Messages) => messages.pageTitles.developer,
  },
  {
    link: linkOptions({ to: "/settings/data" }),
    label: (messages: Messages) => messages.pageTitles.data,
  },
  {
    link: linkOptions({ to: "/settings/closure" }),
    label: (messages: Messages) => messages.pageTitles.closure,
  },
];

// --------------------------------------------------

/**
 * 本人の設定の画面の枠。
 * ログインが要り、未ログインではログインを案内する。
 * 設定の画面を移るタブは、リンクのタブとし、今の画面を選んだ状態にする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 * @see ./link-tabs.tsx
 */
export function SettingsLayout({
  title,
  children,
}: Readonly<{ title: string; children: (user: SessionUser) => ReactNode }>) {
  const messages = useMessages();
  // `/settings/`のような末尾の`/`を除き、タブのリンク先と比べる。
  const pathname = useLocation({
    select: (location) => location.pathname.replace(/(?<=.)\/$/, ""),
  });
  return (
    <SignInGate title={title}>
      {(user) => (
        <PageLayout title={title}>
          <LinkTabs
            label={messages.settings.navigation}
            tabs={SETTINGS_PAGES.map((page) => ({
              id: page.link.to,
              label: page.label(messages),
              href: page.link,
            }))}
            selectedKey={pathname}
            className="mt-4"
          >
            <div className="mt-4 flex flex-col gap-6">{children(user)}</div>
          </LinkTabs>
        </PageLayout>
      )}
    </SignInGate>
  );
}
