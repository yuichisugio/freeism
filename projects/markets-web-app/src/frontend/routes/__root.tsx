import {
  createRootRouteWithContext,
  HeadContent,
  Outlet,
  ScriptOnce,
  Scripts,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

import { AppProviders } from "../components/app-providers.tsx";
import { AppFrame } from "../components/layout/app-frame.tsx";
import { NotFoundScreen } from "../components/layout/error-screens.tsx";
import { DOCUMENT_SCRIPT } from "../i18n/document-script.ts";
import type { RouterContext } from "../router.tsx";
import appCss from "../styles/app.css?url";

const SITE_NAME = "Freeism Markets";
const SITE_DESCRIPTION =
  "評価軸ごとのポイントで、商品やサービスを出品・入札できるオークションです。";

/**
 * すべての画面の根。
 * タイトル・説明・OGPは、静的生成するページを除く全画面で共通とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド
 */
export const Route = createRootRouteWithContext<RouterContext>()({
  ssr: true,
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: SITE_NAME },
      { name: "description", content: SITE_DESCRIPTION },
      { property: "og:site_name", content: SITE_NAME },
      { property: "og:type", content: "website" },
      { property: "og:title", content: SITE_NAME },
      { property: "og:description", content: SITE_DESCRIPTION },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
    ],
  }),
  shellComponent: RootDocument,
  component: () => (
    <AppFrame>
      <Outlet />
    </AppFrame>
  ),
  notFoundComponent: NotFoundScreen,
});

/** 言語と配色は、描画の前にスクリプトが反映する。 */
function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="ja" suppressHydrationWarning>
      <head>
        <HeadContent />
        <ScriptOnce>{DOCUMENT_SCRIPT}</ScriptOnce>
      </head>
      <body>
        <noscript>
          <p>
            このサイトの利用にはJavaScriptが必要です。ブラウザの設定でJavaScriptを有効にして、ページを再読み込みしてください。
          </p>
          <p lang="en">
            JavaScript is required to use this site. Enable JavaScript in your browser settings,
            then reload this page.
          </p>
        </noscript>
        <AppProviders>{children}</AppProviders>
        <Scripts />
      </body>
    </html>
  );
}
