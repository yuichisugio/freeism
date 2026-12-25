import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import {
  type AuctionSummary,
  auctionSummarySchema,
  type BidAuction,
  bidAuctionSchema,
} from "../../../shared/contracts/auctions.ts";
import { pageRequestSchema } from "../../../shared/contracts/requests.ts";
import { pageResponseSchema } from "../../../shared/contracts/responses.ts";
import {
  type SettlementSummary,
  settlementSummarySchema,
} from "../../../shared/contracts/settlements.ts";
import { normalizeAmount } from "../../../shared/utils/amount.ts";
import { listBidAuctions } from "../../usecases/list-bid-auctions.ts";
import { listCreatedAuctions } from "../../usecases/list-created-auctions.ts";
import { listSettlements } from "../../usecases/list-settlements.ts";
import type { AppEnv } from "../app-env.ts";
import { toAuctionSummary } from "../auction-responses.ts";
import { requireCookieSession } from "../auth/viewer-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { pageResponse } from "../responses.ts";

/**
 * 本人の出品・入札・決済の履歴のAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#履歴
 */
export const historyRoutes = new Hono<AppEnv>()
  .query(
    "/me/auctions",
    describeRoute({
      operationId: "listCreatedAuctions",
      summary: "List the auctions the user created",
      responses: {
        ...documentSuccess(
          200,
          "A page of the user's own auctions, newest first.",
          pageResponseSchema(auctionSummarySchema),
        ),
        ...documentProblems("VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", pageRequestSchema),
    async (c) => {
      const { items, ...pageInfo } = await listCreatedAuctions(c.var.dependencies, {
        viewerUserId: c.var.viewer.userId,
        page: c.req.valid("json").page,
      });
      return pageResponse<AuctionSummary>(c, { ...pageInfo, items: items.map(toAuctionSummary) });
    },
  )
  .query(
    "/me/bid-auctions",
    describeRoute({
      operationId: "listBidAuctions",
      summary: "List the auctions the user bid on",
      responses: {
        ...documentSuccess(
          200,
          "A page of the auctions, ordered by the user's latest bid, newest first.",
          pageResponseSchema(bidAuctionSchema),
        ),
        ...documentProblems("VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", pageRequestSchema),
    async (c) => {
      const { items, ...pageInfo } = await listBidAuctions(c.var.dependencies, {
        viewerUserId: c.var.viewer.userId,
        page: c.req.valid("json").page,
      });
      return pageResponse<BidAuction>(c, {
        ...pageInfo,
        items: items.map(({ myBid, ...auction }) => ({
          ...toAuctionSummary(auction),
          myBid: { ...myBid, price: normalizeAmount(myBid.price) },
        })),
      });
    },
  )
  .query(
    "/me/settlements",
    describeRoute({
      operationId: "listSettlements",
      summary: "List the settlements the user takes part in",
      responses: {
        ...documentSuccess(
          200,
          "A page of the settlements as a seller, bidder, or buyer, newest first.",
          pageResponseSchema(settlementSummarySchema),
        ),
        ...documentProblems("VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", pageRequestSchema),
    async (c) => {
      const { items, ...pageInfo } = await listSettlements(c.var.dependencies, {
        viewerUserId: c.var.viewer.userId,
        page: c.req.valid("json").page,
      });
      return pageResponse<SettlementSummary>(c, {
        ...pageInfo,
        items: items.map(({ debitedAt, packageTick, winners, ...settlement }) => ({
          ...settlement,
          debitedAt: debitedAt && debitedAt.toISOString(),
          packageTick: normalizeAmount(packageTick),
          winners: winners.map(({ unitPrice, ...winner }) => ({
            ...winner,
            unitPrice: normalizeAmount(unitPrice),
          })),
        })),
      });
    },
  );
