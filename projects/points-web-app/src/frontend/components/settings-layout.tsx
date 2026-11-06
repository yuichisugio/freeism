import { Tabs } from "@heroui/react";
import { useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { SessionUser } from "../auth/session-user";
import { type Messages, useMessages } from "../i18n/messages";
import { PageLayout } from "./page-layout";
import { SignInGate } from "./sign-in-gate";

/**
 * 本人の設定の画面の一覧。
 * 設定の各画面の上に、画面を移るリンクのタブとして並べる。
 */
const SETTINGS_PAGES: readonly { href: string; label: (messages: Messages) => string }[] = [
  { href: "/settings", label: (messages) => messages.settings.profileTab },
  { href: "/settings/points", label: (messages) => messages.settings.pointsTab },
  {
    href: "/settings/auto-distribution",
    label: (messages) => messages.pageTitles.autoDistribution,
  },
  { href: "/settings/exchange", label: (messages) => messages.pageTitles.exchange },
  { href: "/settings/transfer", label: (messages) => messages.pageTitles.transfer },
];

/**
 * 本人の設定の画面の枠。
 * ログインが要り、未ログインではログインを案内する。
 * 設定の画面を移るタブは、HeroUI（React Aria）のリンクのタブとし、今の画面を選んだ状態にする。
 * 矢印キーではフォーカスだけを移し、Enter・Spaceで画面を移る（`keyboardActivation="manual"`）。
 * 矢印キーを押すたびに画面を移って、フォーカスを失ったり未保存の確認を開いたりしないためである。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 * @see https://react-aria.adobe.com/Tabs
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
          <Tabs selectedKey={pathname} keyboardActivation="manual" className="mt-4">
            <Tabs.ListContainer>
              <Tabs.List aria-label={messages.settings.navigation}>
                {SETTINGS_PAGES.map((page) => (
                  <Tabs.Tab key={page.href} id={page.href} href={page.href}>
                    {page.label(messages)}
                    <Tabs.Indicator />
                  </Tabs.Tab>
                ))}
              </Tabs.List>
            </Tabs.ListContainer>
            <Tabs.Panel id={pathname}>
              <div className="mt-4 flex flex-col gap-6">{children(user)}</div>
            </Tabs.Panel>
          </Tabs>
        </PageLayout>
      )}
    </SignInGate>
  );
}
