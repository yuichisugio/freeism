import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { type Badge, badgeSchema } from "../../../shared/contracts/badges.ts";
import { getBadge } from "../../usecases/get-badge.ts";
import type { AppEnv } from "../app-env.ts";
import { documentSuccess } from "../openapi.ts";

/** 落札の記録は後から変わらないため、Shields.ioに1日キャッシュさせる。 */
const WINNER_CACHE_SECONDS = 86_400;

/**
 * Shields.ioが読み取る、落札のバッジのAPI。
 * Shields.ioの形式に合わせ、`{ data, meta }`で包まずに返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公開api--shieldsioのバッジ
 */
export const badgeRoutes = new Hono<AppEnv>().get(
  "/auctions/:auctionId/winners/:winnerUserId/badge",
  describeRoute({
    operationId: "getBadge",
    summary: "Get a Shields.io badge for a winner",
    security: [],
    responses: documentSuccess(200, "A Shields.io endpoint badge.", badgeSchema),
  }),
  async (c) => {
    const message = await getBadge(c.var.dependencies, c.req.param());
    return c.json<Badge>({
      schemaVersion: 1,
      label: "Freeism Markets 落札",
      message: message ?? "落札の記録なし",
      isError: message === null,
      ...(message !== null && { cacheSeconds: WINNER_CACHE_SECONDS }),
    });
  },
);
