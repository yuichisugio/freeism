import { type Context, Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  type AuctionVersion,
  auctionVersionSchema,
  createAuctionsRequestSchema,
  updateAuctionRequestSchema,
} from "../../../shared/contracts/auction-inputs.ts";
import { emptyRequestSchema } from "../../../shared/contracts/requests.ts";
import { dataResponseSchema } from "../../../shared/contracts/responses.ts";
import { cancelAuction } from "../../usecases/cancel-auction.ts";
import { createAuctions } from "../../usecases/create-auctions.ts";
import { updateAuction } from "../../usecases/update-auction.ts";
import type { AppEnv } from "../app-env.ts";
import { requireCookieSession } from "../auth/viewer-middleware.ts";
import { completeAfterDisconnect } from "../middleware/external-request-middleware.ts";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { successResponse } from "../responses.ts";

/**
 * 出品の作成・編集・取消のAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#出品api
 */
export const auctionRoutes = new Hono<AppEnv>()
  .post(
    "/auctions",
    describeRoute({
      operationId: "createAuctions",
      summary: "Create auctions",
      description: "Creates all auctions, or none of them if any auction is invalid.",
      responses: {
        ...documentSuccess(
          201,
          "The created auctions, in the order of the request.",
          dataResponseSchema(v.array(auctionVersionSchema)),
        ),
        ...documentProblems("POINTS_LINK_REQUIRED", "VALIDATION_FAILED", "DEPENDENCY_UNAVAILABLE"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", createAuctionsRequestSchema),
    requireIdempotencyKey,
    completeAfterDisconnect,
    async (c) => {
      const { responseStatus, data } = await createAuctions(withWaitUntil(c), {
        userId: c.var.viewer.userId,
        idempotencyKey: c.var.idempotencyKey,
        auctions: c.req.valid("json").auctions,
      });
      return successResponse<AuctionVersion[]>(c, data, responseStatus);
    },
  )
  .patch(
    "/auctions/:auctionId",
    describeRoute({
      operationId: "updateAuction",
      summary: "Edit an auction before it starts",
      description:
        "Changes only the fields that are sent. Send null to remove an optional field. To change the points to bid with, send pointsConnectionId together with pointPackages or evaluationCriteria.",
      responses: {
        ...documentSuccess(
          200,
          "The auction was edited.",
          dataResponseSchema(auctionVersionSchema),
        ),
        ...documentProblems(
          "PERMISSION_DENIED",
          "POINTS_LINK_REQUIRED",
          "RESOURCE_NOT_FOUND",
          "AUCTION_CANCELLED",
          "AUCTION_ALREADY_STARTED",
          "VERSION_CONFLICT",
          "VALIDATION_FAILED",
          "DEPENDENCY_UNAVAILABLE",
        ),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", updateAuctionRequestSchema),
    completeAfterDisconnect,
    async (c) => {
      const {
        expectedVersion,
        pointsConnectionId,
        pointPackages = [],
        evaluationCriteria = [],
        ...changes
      } = c.req.valid("json");
      return successResponse<AuctionVersion>(
        c,
        await updateAuction(withWaitUntil(c), {
          userId: c.var.viewer.userId,
          auctionId: c.req.param("auctionId"),
          expectedVersion,
          changes,
          pointSelection:
            pointsConnectionId === undefined
              ? undefined
              : { pointsConnectionId, pointPackages, evaluationCriteria },
        }),
      );
    },
  )
  .post(
    "/auctions/:auctionId/cancellations",
    describeRoute({
      operationId: "cancelAuction",
      summary: "Cancel an auction",
      description:
        "The seller can cancel an auction before it starts. An app admin can cancel it until it ends.",
      responses: {
        ...documentSuccess(
          200,
          "The auction was cancelled.",
          dataResponseSchema(auctionVersionSchema),
        ),
        ...documentProblems(
          "PERMISSION_DENIED",
          "RESOURCE_NOT_FOUND",
          "AUCTION_CANCELLED",
          "AUCTION_ALREADY_STARTED",
          "AUCTION_NOT_OPEN",
          "BUY_NOW_PENDING",
          "VALIDATION_FAILED",
        ),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    async (c) =>
      successResponse<AuctionVersion>(
        c,
        await cancelAuction(withWaitUntil(c), {
          auctionId: c.req.param("auctionId"),
          operator: c.var.viewer,
        }),
      ),
  );

// --------------------------------------------------

/** 応答を遅らせずにAuctionRoomへ知らせるため、要求ごとの`waitUntil`を実装に加える。 */
function withWaitUntil({
  var: { dependencies },
  executionCtx,
}: {
  var: Pick<AppEnv["Variables"], "dependencies">;
  executionCtx: Context["executionCtx"];
}) {
  return {
    ...dependencies,
    waitUntil: (task: Promise<void>) => executionCtx.waitUntil(task),
  };
}
