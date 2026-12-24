import { HeadContent, Outlet, Scripts, createRootRoute } from "@tanstack/react-router";

import appCss from "../styles/app.css?url";

export const Route = createRootRoute({
  ssr: true,
  head: () => ({ links: [{ rel: "stylesheet", href: appCss }] }),
  component: () => (
    <html lang="ja">
      <head>
        <HeadContent />
      </head>
      <body>
        <Outlet />
        <Scripts />
      </body>
    </html>
  ),
});
