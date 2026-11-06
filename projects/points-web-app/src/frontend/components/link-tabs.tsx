import { Tabs } from "@heroui/react";
import type { ToOptions } from "@tanstack/react-router";
import type { ReactNode } from "react";

/**
 * リンクのタブの1つ。
 * `href`は、タブを選んだときの移動先とする。
 */
export interface LinkTab<TId extends string> {
  id: TId;
  label: string;
  href: ToOptions;
}

/**
 * 選んでいるタブを、表示したときに帯の中の見える位置までスクロールする。
 * 画面を移るたびに帯は作り直され、先頭から表示される。
 * 端のタブは帯のぼかし（ScrollShadow）にかからないよう、帯の中央へ寄せる。
 */
function scrollTabIntoView(element: HTMLElement | null) {
  element?.scrollIntoView({ block: "nearest", inline: "center" });
}

/**
 * 画面を移るリンクのタブと、選んでいるタブの内容。
 * HeroUI（React Aria）のリンクのタブとし、選んでいるタブはURLから決めた`selectedKey`とする。
 * 矢印キーではフォーカスだけを移し、Enter・Spaceで画面を移る（`keyboardActivation="manual"`）。
 * 矢印キーを押すたびに画面を移って、フォーカスを失ったり未保存の確認を開いたりしないためである。
 * 表示したときに、選んでいるタブを見える位置までスクロールする。
 * @see https://react-aria.adobe.com/Tabs
 * @see ./settings-layout.tsx
 * @see ./manage/manage-layout.tsx
 */
export function LinkTabs<TId extends string>({
  label,
  tabs,
  selectedKey,
  className,
  children,
}: Readonly<{
  label: string;
  tabs: readonly LinkTab<TId>[];
  selectedKey: TId;
  className?: string;
  children: ReactNode;
}>) {
  return (
    <Tabs selectedKey={selectedKey} keyboardActivation="manual" className={className}>
      <Tabs.ListContainer>
        <Tabs.List aria-label={label}>
          {tabs.map((tab) => (
            <Tabs.Tab
              key={tab.id}
              id={tab.id}
              href={tab.href}
              ref={tab.id === selectedKey ? scrollTabIntoView : undefined}
            >
              {tab.label}
              <Tabs.Indicator />
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs.ListContainer>
      <Tabs.Panel id={selectedKey}>{children}</Tabs.Panel>
    </Tabs>
  );
}
