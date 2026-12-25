import { I18nProvider, RouterProvider } from "@heroui/react";
import {
  HeadContent,
  type NavigateOptions,
  Outlet,
  ScriptOnce,
  Scripts,
  type ToOptions,
  createRootRouteWithContext,
  useRouter,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

import { AppShell } from "../components/app-shell";
import { NotFoundPage } from "../components/not-found-page";
import { languageInitScript, useLanguage } from "../i18n/language";
import type { RouterContext } from "../router";
import appCss from "../styles/app.css?url";
import { colorSchemeInitScript } from "../styles/color-scheme";

/**
 * 更新前のHTMLから、新しい配信で消えたチャンクを読み込めなかった場合に、画面を読み込み直すスクリプト。
 * @see https://vite.dev/guide/build#load-error-handling
 */
const RELOAD_ON_PRELOAD_ERROR_SCRIPT = `addEventListener("vite:preloadError", () => location.reload())`;

/**
 * hydrationの前に実行するスクリプト。
 * 言語と配色を描画前に`<html>`へ反映し、チャンクの読み込みの失敗を待ち受ける。
 */
const DOCUMENT_INIT_SCRIPT = [
  languageInitScript,
  colorSchemeInitScript,
  RELOAD_ON_PRELOAD_ERROR_SCRIPT,
].join(";\n");

/**
 * HeroUI（React Aria）の部品の`href`と`routerOptions`の型。
 * `href`はTanStack Routerの移動先の指定（`to`・`params`・`search`）とし、存在しない経路や足りない値を型検査で見つける。
 * @see https://react-aria.adobe.com/routing
 */
declare module "react-aria-components" {
  interface RouterConfig {
    href: ToOptions;
    routerOptions: Omit<NavigateOptions, keyof ToOptions>;
  }
}

export const Route = createRootRouteWithContext<RouterContext>()({
  // 既定はサーバーで描画しない（`start.ts`）。静的生成するページの経路だけ、全体の枠と合わせてサーバーで描画する。
  ssr: true,
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Freeism Points" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
    ],
  }),
  shellComponent: RootDocument,
  component: RootLayout,
  notFoundComponent: NotFoundPage,
});

/**
 * 全画面に共通するHTMLの枠。
 * SPAの初期HTMLと静的生成するページにも、この枠を出力する。
 * 描画前のスクリプトが`<html>`の`lang`・`class`・`data-theme`を変えるため、hydrationでは属性の差を許す。
 * JavaScriptが無効な場合は本文を隠し、日英で有効化と再読み込みを案内する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
function RootDocument({ children }: Readonly<{ children: ReactNode }>) {
  const language = useLanguage();
  return (
    <html lang={language} suppressHydrationWarning>
      <head>
        <ScriptOnce>{DOCUMENT_INIT_SCRIPT}</ScriptOnce>
        <HeadContent />
      </head>
      <body>
        <noscript>
          <style>{"body > :not(noscript) { display: none; }"}</style>
          <p lang="ja">
            このサイトの利用にはJavaScriptが必要です。ブラウザの設定でJavaScriptを有効にして、ページを再読み込みしてください。
          </p>
          <p lang="en">
            JavaScript is required to use this site. Enable JavaScript in your browser settings,
            then reload this page.
          </p>
        </noscript>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

/**
 * 全画面に共通する枠。
 * 選んだ言語を、HeroUIの部品の書式と読み上げの言語にも使う。
 * HeroUI（React Aria）のリンクの部品は、TanStack Routerで画面の中を移動させ、未保存の入力の確認も通す。
 * リンクの`<a>`の`href`は、移動先の指定からTanStack Routerで作る。
 * React Ariaは`href`のない部品にも空の文字列で`useHref`を呼ぶため、文字列はそのまま返す。
 * @see https://react-aria.adobe.com/routing
 */
function RootLayout() {
  const router = useRouter();
  return (
    <I18nProvider locale={useLanguage()}>
      <RouterProvider
        navigate={(to, options) => void router.navigate({ ...to, ...options })}
        useHref={(to) => (typeof to === "string" ? to : router.buildLocation(to).href)}
      >
        <AppShell>
          <Outlet />
        </AppShell>
      </RouterProvider>
    </I18nProvider>
  );
}
