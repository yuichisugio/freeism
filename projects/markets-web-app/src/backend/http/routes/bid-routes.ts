import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import {
  type AcceptedBid,
  acceptedBidSchema,
  placeBidRequestSchema,
} from "../../../shared/contracts/bids.ts";
import { dataResponseSchema } from "../../../shared/contracts/responses.ts";
import { requestAutoBidDeletion } from "../../usecases/request-auto-bid-deletion.ts";
import { requestBid } from "../../usecases/request-bid.ts";
import type { AppEnv } from "../app-env.ts";
import { requireCookieSession } from "../auth/viewer-middleware.ts";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { successResponse } from "../responses.ts";

/**
 * 入札と、自動入札の設定・取消のAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#入札api
 */
export const bidRoutes = new Hono<AppEnv>()
  .post(
    "/auctions/:auctionId/bids",
    describeRoute({
      operationId: "placeBid",
      summary: "Place a bid or set an automatic bidding limit",
      description:
        "Send priceTickCount, autoBidMaxTickCount, or both. pointsConnectionId is required until the first bid or buy-now fixes the points account that pays for this auction, and optional after that. When you retry, send the same body with the same Idempotency-Key. Bids cannot be withdrawn, and later bids cannot lower the price or the quantity.",
      responses: {
        ...documentSuccess(
          200,
          "The bid was accepted. acceptedPriceTickCount is the bidder's current price after automatic bidding.",
          dataResponseSchema(acceptedBidSchema),
        ),
        ...documentProblems(
          "POINTS_LINK_REQUIRED",
          "SELLER_CANNOT_BID",
          "RESOURCE_NOT_FOUND",
          "AUCTION_NOT_OPEN",
          "BUY_NOW_PENDING",
          "BID_TOO_LOW",
          "VALIDATION_FAILED",
          "INVALID_QUANTITY",
          "INVALID_PRICE_TICK",
        ),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", placeBidRequestSchema),
    requireIdempotencyKey,
    async (c) => {
      const { pointsConnectionId, quantity, priceTickCount, autoBidMaxTickCount } =
        c.req.valid("json");
      return successResponse<AcceptedBid>(
        c,
        await requestBid(c.var.dependencies, {
          auctionId: c.req.param("auctionId"),
          userId: c.var.viewer.userId,
          idempotencyKey: c.var.idempotencyKey,
          pointsConnectionId,
          quantity,
          priceTickCount,
          autoBidMaxTickCount,
        }),
      );
    },
  )
  .delete(
    "/auctions/:auctionId/auto-bid",
    describeRoute({
      operationId: "deleteAutoBid",
      summary: "Remove the user's automatic bidding limit",
      description: "Bids that were already accepted remain.",
      responses: {
        204: { description: "The user has no automatic bidding limit for the auction." },
        ...documentProblems("RESOURCE_NOT_FOUND", "AUCTION_NOT_OPEN", "BUY_NOW_PENDING"),
      },
    }),
    requireCookieSession,
    async (c) => {
      await requestAutoBidDeletion(c.var.dependencies, {
        auctionId: c.req.param("auctionId"),
        userId: c.var.viewer.userId,
      });
      return c.body(null, 204);
    },
  );
