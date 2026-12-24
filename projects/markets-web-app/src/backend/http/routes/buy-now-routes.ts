import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import {
  type AcceptedPurchase,
  acceptedPurchaseSchema,
  buyAuctionRequestSchema,
} from "../../../shared/contracts/buy-now.ts";
import { dataResponseSchema } from "../../../shared/contracts/responses.ts";
import { requestBuyNow } from "../../usecases/request-buy-now.ts";
import type { AppEnv } from "../app-env.ts";
import { requireCookieSession } from "../auth/viewer-middleware.ts";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { successResponse } from "../responses.ts";

/**
 * 即時購入のAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#即時購入api
 */
export const buyNowRoutes = new Hono<AppEnv>().post(
  "/auctions/:auctionId/buy-now",
  describeRoute({
    operationId: "buyAuction",
    summary: "Buy items immediately at the buy-now price",
    description:
      "Reserves the whole quantity and debits points in the background. Poll the settlement for the result. pointsConnectionId is required until the first bid or buy-now fixes the points account that pays for this auction, and optional after that. When you retry, send the same body with the same Idempotency-Key.",
    responses: {
      ...documentSuccess(
        202,
        "The quantity was reserved and the settlement started.",
        dataResponseSchema(acceptedPurchaseSchema),
      ),
      ...documentProblems(
        "POINTS_LINK_REQUIRED",
        "SELLER_CANNOT_BID",
        "RESOURCE_NOT_FOUND",
        "AUCTION_NOT_OPEN",
        "BUY_NOW_UNAVAILABLE",
        "BUY_NOW_PENDING",
        "BUY_NOW_QUANTITY_UNAVAILABLE",
        "VALIDATION_FAILED",
        "INVALID_QUANTITY",
      ),
    },
  }),
  requireCookieSession,
  jsonBody(),
  requestValidator("json", buyAuctionRequestSchema),
  requireIdempotencyKey,
  async (c) => {
    const { pointsConnectionId, quantity } = c.req.valid("json");
    return successResponse<AcceptedPurchase>(
      c,
      await requestBuyNow(c.var.dependencies, {
        auctionId: c.req.param("auctionId"),
        userId: c.var.viewer.userId,
        idempotencyKey: c.var.idempotencyKey,
        pointsConnectionId,
        quantity,
      }),
      202,
    );
  },
);
