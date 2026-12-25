import BigNumber from "bignumber.js";
import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import {
  type AuctionDetail,
  auctionDetailSchema,
  type AuctionSummary,
  auctionSummarySchema,
  type Bid,
  bidSchema,
  listAuctionsRequestSchema,
} from "../../../shared/contracts/auctions.ts";
import { emptyRequestSchema, pageRequestSchema } from "../../../shared/contracts/requests.ts";
import { dataResponseSchema, pageResponseSchema } from "../../../shared/contracts/responses.ts";
import { getAuction } from "../../usecases/get-auction.ts";
import { listAuctions } from "../../usecases/list-auctions.ts";
import { listBids } from "../../usecases/list-bids.ts";
import type { AppEnv } from "../app-env.ts";
import { toAuctionDetail, toAuctionSummary, toBid } from "../auction-responses.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { ApiError } from "../problem-details.ts";
import { pageResponse, successResponse } from "../responses.ts";

/**
 * 公開するオークションの一覧・詳細・入札履歴のAPI。
 * ログインしていなくても取得できる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#一覧と詳細のapi
 */
export const auctionViewRoutes = new Hono<AppEnv>()
  .query(
    "/auctions",
    describeRoute({
      operationId: "listAuctions",
      summary: "List auctions",
      responses: {
        ...documentSuccess(
          200,
          "A page of the auctions that match every condition, newest first.",
          pageResponseSchema(auctionSummarySchema),
        ),
        ...documentProblems("AUTHENTICATION_REQUIRED", "VALIDATION_FAILED"),
      },
    }),
    jsonBody(),
    requestValidator("json", listAuctionsRequestSchema),
    async (c) => {
      const { page, currentPriceMin, currentPriceMax, ...filter } = c.req.valid("json");
      const viewerUserId = c.var.viewer?.userId ?? null;
      if (filter.watchedOnly && viewerUserId === null) {
        throw new ApiError("AUTHENTICATION_REQUIRED");
      }
      const { items, ...pageInfo } = await listAuctions(c.var.dependencies, {
        filter: {
          ...filter,
          currentPriceMin: toBigNumber(currentPriceMin),
          currentPriceMax: toBigNumber(currentPriceMax),
        },
        page,
        viewerUserId,
      });
      return pageResponse<AuctionSummary>(c, { ...pageInfo, items: items.map(toAuctionSummary) });
    },
  )
  .query(
    "/auctions/:auctionId",
    describeRoute({
      operationId: "getAuction",
      summary: "Get an auction",
      responses: {
        ...documentSuccess(
          200,
          "The auction with the current bid of every bidder.",
          dataResponseSchema(auctionDetailSchema),
        ),
        ...documentProblems("RESOURCE_NOT_FOUND", "VALIDATION_FAILED"),
      },
    }),
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    async (c) =>
      successResponse<AuctionDetail>(
        c,
        toAuctionDetail(
          await getAuction(c.var.dependencies, {
            auctionId: c.req.param("auctionId"),
            viewerUserId: c.var.viewer?.userId ?? null,
          }),
        ),
      ),
  )
  .query(
    "/auctions/:auctionId/bids",
    describeRoute({
      operationId: "listBids",
      summary: "List the bids of an auction",
      responses: {
        ...documentSuccess(
          200,
          "A page of the bid history, newest first.",
          pageResponseSchema(bidSchema),
        ),
        ...documentProblems("RESOURCE_NOT_FOUND", "VALIDATION_FAILED"),
      },
    }),
    jsonBody(),
    requestValidator("json", pageRequestSchema),
    async (c) => {
      const { items, ...pageInfo } = await listBids(c.var.dependencies, {
        auctionId: c.req.param("auctionId"),
        page: c.req.valid("json").page,
      });
      return pageResponse<Bid>(c, { ...pageInfo, items: items.map(toBid) });
    },
  );

// --------------------------------------------------

function toBigNumber(amount: string | undefined): BigNumber | undefined {
  return amount === undefined ? undefined : new BigNumber(amount);
}
