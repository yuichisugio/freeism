import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { subscribeAuctionEvents } from "../../usecases/subscribe-auction-events.ts";
import type { AppEnv } from "../app-env.ts";
import { requireCookieSessionIncludingClosed } from "../auth/viewer-middleware.ts";
import { sameOriginWebSocket } from "../middleware/web-socket-middleware.ts";

/**
 * オークションの変更を、開いている画面へWebSocketで届ける経路。
 * 運用のログに出す`operationId`だけを付け、OpenAPIの文書には含めない。
 * 届くのは公開の情報だけのため、退会済みの本人にも、公開ページの閲覧として許す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#リアルタイム配信
 */
export const auctionEventRoutes = new Hono<AppEnv>().get(
  "/auctions/:auctionId/events",
  describeRoute({ operationId: "subscribeAuctionEvents", hide: true }),
  sameOriginWebSocket,
  requireCookieSessionIncludingClosed,
  (c) =>
    subscribeAuctionEvents(c.var.dependencies, {
      auctionId: c.req.param("auctionId"),
      // CookieなどをAuctionRoomへ渡さないように、切り替えに必要なヘッダーだけの要求を作る。
      upgradeRequest: new Request(c.req.url, { headers: { Upgrade: "websocket" } }),
    }),
);
