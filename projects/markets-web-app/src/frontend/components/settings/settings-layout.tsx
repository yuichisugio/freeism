import { Label, ListBox, Select } from "@heroui/react";
import { useLocation, useRouter } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { readReturnPath } from "../../auth/return-path.ts";
import { useMessages } from "../../i18n/language.ts";
import { settingsMessages } from "../../i18n/messages/settings-messages.ts";
import { AppLink, TextLink } from "../app-link.tsx";

/** 設定の4画面の枠。広い画面では左のメニュー、スマートフォンの幅では選択欄で切り替える。 */
export function SettingsLayout({ children }: { children: ReactNode }) {
  const { menu, pages } = useMessages(settingsMessages);
  const pathname = useLocation({ select: (location) => location.pathname });
  const router = useRouter();
  const items = [
    { href: "/settings", label: pages.profile },
    { href: "/settings/login-methods", label: pages.loginMethods },
    { href: "/settings/points-connection", label: pages.points },
    { href: "/settings/accounts-connection", label: pages.accounts },
  ];

  return (
    <div className="grid items-start gap-x-10 gap-y-5 wide:grid-cols-[190px_minmax(0,720px)]">
      <nav aria-label={menu} className="sticky top-22 max-wide:hidden">
        <ul className="grid gap-0.5">
          {items.map(({ href, label }) => (
            <li key={href}>
              <AppLink
                aria-current={href === pathname ? "page" : undefined}
                className="text-muted hover:bg-surface-secondary aria-[current=page]:bg-default aria-[current=page]:text-foreground block rounded-xl px-3 py-2 hover:no-underline aria-[current=page]:font-semibold"
                href={href}
              >
                {label}
              </AppLink>
            </li>
          ))}
        </ul>
      </nav>
      <Select
        className="wide:hidden"
        fullWidth
        onChange={(href) => void router.navigate({ href: String(href) })}
        value={pathname}
      >
        <Label className="sr-only">{menu}</Label>
        <Select.Trigger>
          <Select.Value />
          <Select.Indicator />
        </Select.Trigger>
        <Select.Popover>
          <ListBox>
            {items.map(({ href, label }) => (
              <ListBox.Item id={href} key={href} textValue={label}>
                {label}
                <ListBox.ItemIndicator />
              </ListBox.Item>
            ))}
          </ListBox>
        </Select.Popover>
      </Select>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/**
 * 設定の1画面。
 * スマートフォンの幅では、選択欄が画面の名前を示すため、見出しを読み上げだけにする。
 * ログインや連携の前に見ていた画面があれば、戻るリンクを表示する。
 */
export function SettingsPage({ title, children }: { title: string; children: ReactNode }) {
  const { backToPrevious } = useMessages(settingsMessages);
  const returnPath = readReturnPath();
  return (
    <>
      <h1 className="mb-5 max-wide:sr-only">{title}</h1>
      {returnPath && (
        <p className="mb-5">
          <TextLink href={returnPath}>{backToPrevious}</TextLink>
        </p>
      )}
      <div className="grid gap-7">{children}</div>
    </>
  );
}
