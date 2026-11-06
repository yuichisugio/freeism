import { I18nProvider } from "@heroui/react";
import {
  HeadContent,
  Link,
  Outlet,
  ScriptOnce,
  Scripts,
  createRootRouteWithContext,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

import { PageLayout } from "../components/page-layout";
import { languageInitScript, useLanguage } from "../i18n/language";
import { useMessages } from "../i18n/messages";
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

export const Route = createRootRouteWithContext<RouterContext>()({
  // 既定はサーバーで描画しない（`start.ts`）。静的生成するページの経路だけ、全体の枠と合わせてサーバーで描画する。
  ssr: true,
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Freeism Points" },
    ],
    links: [{ rel: "stylesheet", href: appCss }],
  }),
  shellComponent: RootDocument,
  component: RootLayout,
  notFoundComponent: NotFound,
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
 */
function RootLayout() {
  return (
    <I18nProvider locale={useLanguage()}>
      <Outlet />
    </I18nProvider>
  );
}

/**
 * 存在しないURLの画面。
 */
function NotFound() {
  const messages = useMessages();
  return (
    <PageLayout title={messages.notFound.title}>
      <p className="mt-2">{messages.notFound.description}</p>
      <Link to="/" className="mt-4 inline-block underline">
        {messages.notFound.backToHome}
      </Link>
    </PageLayout>
  );
}
