import { Header, ListBox, Select, useMediaQuery } from "@heroui/react";
import {
  Link,
  type LinkOptions,
  linkOptions,
  useLocation,
  useNavigate,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { SessionUser } from "../auth/session-user";
import { type Messages, useMessages } from "../i18n/messages";
import { MainContent, PageHeading } from "./page-layout";
import { SignInGate } from "./sign-in-gate";

/**
 * 設定の画面の一覧を、本文の左に置く幅。
 * サイドバーと並べても本文の幅が残るよう、Tailwind CSSの標準の`lg`と同じ値とする。
 */
const MENU_QUERY = "(min-width: 64rem)";

/**
 * 設定の画面の分類の1つ。
 */
interface SettingsGroup {
  label: (messages: Messages) => string;
  pages: {
    link: LinkOptions & { to: string };
    label: (messages: Messages) => string;
  }[];
}

/**
 * 本人の設定の画面の一覧。
 * 分類ごとに並べ、移動先はTanStack Routerの型の付いた指定とする。
 */
const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  {
    label: (messages: Messages) => messages.settings.accountGroup,
    pages: [
      {
        link: linkOptions({ to: "/settings" }),
        label: (messages: Messages) => messages.settings.profileTab,
      },
      {
        link: linkOptions({ to: "/settings/points" }),
        label: (messages: Messages) => messages.settings.pointsTab,
      },
      {
        link: linkOptions({ to: "/settings/login-methods" }),
        label: (messages: Messages) => messages.pageTitles.loginMethods,
      },
    ],
  },
  {
    label: (messages: Messages) => messages.settings.receiptGroup,
    pages: [
      {
        link: linkOptions({ to: "/settings/connections" }),
        label: (messages: Messages) => messages.pageTitles.connections,
      },
      {
        link: linkOptions({ to: "/settings/auto-distribution" }),
        label: (messages: Messages) => messages.pageTitles.autoDistribution,
      },
    ],
  },
  {
    label: (messages: Messages) => messages.settings.externalAppGroup,
    pages: [
      {
        link: linkOptions({ to: "/settings/oauth-consents" }),
        label: (messages: Messages) => messages.pageTitles.oauthConsents,
      },
      {
        link: linkOptions({ to: "/settings/developer" }),
        label: (messages: Messages) => messages.pageTitles.developer,
      },
    ],
  },
  {
    label: (messages: Messages) => messages.settings.dataGroup,
    pages: [
      {
        link: linkOptions({ to: "/settings/data" }),
        label: (messages: Messages) => messages.pageTitles.data,
      },
      {
        link: linkOptions({ to: "/settings/closure" }),
        label: (messages: Messages) => messages.pageTitles.closure,
      },
    ],
  },
];

// --------------------------------------------------

/**
 * 本人の設定の画面の枠。
 * ログインが要り、未ログインではログインを案内する。
 * 設定の画面の一覧は、PCの幅では本文の左に並べ、狭い幅では本文の上の選択欄にする。
 * 選択欄は画面の見出しを兼ねるため、狭い幅の見出しは読み上げだけに残す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#公開プロフィールと本人の設定画面
 * @see ../routes/settings/settings.test.tsx
 */
export function SettingsLayout({
  title,
  actions,
  children,
}: Readonly<{
  title: string;
  actions?: ReactNode;
  children: (user: SessionUser) => ReactNode;
}>) {
  return (
    <SignInGate title={title}>
      {(user) => (
        <SettingsFrame title={title} actions={actions}>
          {children(user)}
        </SettingsFrame>
      )}
    </SignInGate>
  );
}

/**
 * 設定の画面の一覧と本文。
 */
function SettingsFrame({
  title,
  actions,
  children,
}: Readonly<{ title: string; actions?: ReactNode; children: ReactNode }>) {
  const hasMenu = useMediaQuery(MENU_QUERY);
  return (
    <MainContent>
      <div className="grid items-start gap-x-10 gap-y-4 lg:grid-cols-[11.875rem_minmax(0,1fr)]">
        {hasMenu ? <SettingsMenu /> : <SettingsSelect />}
        <div className="max-w-180 min-w-0">
          {hasMenu ? (
            <PageHeading title={title} actions={actions} />
          ) : (
            <>
              <h1 className="sr-only">{title}</h1>
              {actions !== undefined && <div className="mb-4 flex justify-end">{actions}</div>}
            </>
          )}
          <div className="flex flex-col gap-7">{children}</div>
        </div>
      </div>
    </MainContent>
  );
}

/**
 * 本文の左に並べる、設定の画面の一覧。
 */
function SettingsMenu() {
  const messages = useMessages();
  return (
    <nav
      aria-label={messages.settings.navigation}
      className="sticky top-7 flex flex-col gap-3.5 in-data-[frame=header]:top-20"
    >
      {SETTINGS_GROUPS.map((group) => (
        <div key={group.pages[0]!.link.to} className="flex flex-col gap-px">
          <h2 className="px-2.5 pb-1 text-xs font-medium text-muted">{group.label(messages)}</h2>
          {group.pages.map((page) => (
            <Link
              key={page.link.to}
              {...page.link}
              activeOptions={{ exact: true, includeSearch: false }}
              className="rounded-3xl px-2.5 py-1.5 text-muted hover:bg-default aria-[current=page]:bg-default-hover aria-[current=page]:font-semibold aria-[current=page]:text-foreground"
            >
              {page.label(messages)}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

/**
 * 本文の上に置く、設定の画面の選択欄。
 * 選ぶとその画面へ移る。
 */
function SettingsSelect() {
  const messages = useMessages();
  const navigate = useNavigate();
  // `/settings/`のような末尾の`/`を除き、画面の経路と比べる。
  const pathname = useLocation({
    select: (location) => location.pathname.replace(/(?<=.)\/$/, ""),
  });
  const pages = SETTINGS_GROUPS.flatMap((group) => group.pages);
  return (
    <Select
      aria-label={messages.settings.navigation}
      value={pathname}
      onChange={(key) => {
        const page = pages.find(({ link }) => link.to === key);
        if (page !== undefined) void navigate(page.link);
      }}
      className="w-full"
    >
      <Select.Trigger>
        <Select.Value />
        <Select.Indicator />
      </Select.Trigger>
      <Select.Popover>
        <ListBox>
          {SETTINGS_GROUPS.map((group) => (
            <ListBox.Section key={group.pages[0]!.link.to}>
              <Header>{group.label(messages)}</Header>
              {group.pages.map((page) => (
                <ListBox.Item key={page.link.to} id={page.link.to} textValue={page.label(messages)}>
                  {page.label(messages)}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              ))}
            </ListBox.Section>
          ))}
        </ListBox>
      </Select.Popover>
    </Select>
  );
}
