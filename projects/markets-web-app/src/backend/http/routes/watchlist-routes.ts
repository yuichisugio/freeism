import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { emptyRequestSchema } from "../../../shared/contracts/requests.ts";
import { addWatchlistItem } from "../../usecases/add-watchlist-item.ts";
import { removeWatchlistItem } from "../../usecases/remove-watchlist-item.ts";
import type { AppEnv } from "../app-env.ts";
import { requireCookieSession } from "../auth/viewer-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems } from "../openapi.ts";

/**
 * 本人のウォッチリストのAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#一覧と詳細のapi
 */
export const watchlistRoutes = new Hono<AppEnv>()
  .put(
    "/me/watchlist/:auctionId",
    describeRoute({
      operationId: "addWatchlistItem",
      summary: "Add an auction to the user's watchlist",
      responses: {
        204: { description: "The auction is on the watchlist." },
        ...documentProblems("RESOURCE_NOT_FOUND", "VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    async (c) => {
      await addWatchlistItem(c.var.dependencies, {
        userId: c.var.viewer.userId,
        auctionId: c.req.param("auctionId"),
      });
      return c.body(null, 204);
    },
  )
  .delete(
    "/me/watchlist/:auctionId",
    describeRoute({
      operationId: "removeWatchlistItem",
      summary: "Remove an auction from the user's watchlist",
      responses: { 204: { description: "The auction is not on the watchlist." } },
    }),
    requireCookieSession,
    async (c) => {
      await removeWatchlistItem(c.var.dependencies, {
        userId: c.var.viewer.userId,
        auctionId: c.req.param("auctionId"),
      });
      return c.body(null, 204);
    },
  );
