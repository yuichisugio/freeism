import { Tabs } from "@heroui/react";
import { linkOptions, useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { SessionUser } from "../auth/session-user";
import { type Messages, useMessages } from "../i18n/messages";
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
    link: linkOptions({ to: "/settings/data" }),
    label: (messages: Messages) => messages.pageTitles.data,
  },
  {
    link: linkOptions({ to: "/settings/closure" }),
    label: (messages: Messages) => messages.pageTitles.closure,
  },
];

/**
 * 選んでいるタブを、表示したときに帯の中の見える位置までスクロールする。
 * 各画面が枠を描くため、画面を移るたびに帯は作り直され、先頭から表示される。
 * 端のタブは帯のぼかし（ScrollShadow）にかからないよう、帯の中央へ寄せる。
 */
function scrollTabIntoView(element: HTMLElement | null) {
  element?.scrollIntoView({ block: "nearest", inline: "center" });
}

// --------------------------------------------------

/**
 * 本人の設定の画面の枠。
 * ログインが要り、未ログインではログインを案内する。
 * 設定の画面を移るタブは、HeroUI（React Aria）のリンクのタブとし、今の画面を選んだ状態にする。
 * 矢印キーではフォーカスだけを移し、Enter・Spaceで画面を移る（`keyboardActivation="manual"`）。
 * 矢印キーを押すたびに画面を移って、フォーカスを失ったり未保存の確認を開いたりしないためである。
 * 表示したときに、選んでいるタブを見える位置までスクロールする。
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
                  <Tabs.Tab
                    key={page.link.to}
                    id={page.link.to}
                    href={page.link}
                    ref={page.link.to === pathname ? scrollTabIntoView : undefined}
                  >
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
