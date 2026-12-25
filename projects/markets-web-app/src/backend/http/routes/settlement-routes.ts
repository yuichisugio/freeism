import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { emptyRequestSchema } from "../../../shared/contracts/requests.ts";
import { dataResponseSchema } from "../../../shared/contracts/responses.ts";
import {
  replaceReviewRequestSchema,
  type Review,
  reviewSchema,
  type Settlement,
  settlementSchema,
} from "../../../shared/contracts/settlements.ts";
import { normalizeAmount } from "../../../shared/utils/amount.ts";
import { getSettlement } from "../../usecases/get-settlement.ts";
import { replaceReview } from "../../usecases/replace-review.ts";
import type { AppEnv } from "../app-env.ts";
import { requireCookieSession } from "../auth/viewer-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { successResponse } from "../responses.ts";

/**
 * 精算と、取引の相互評価のAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#精算の画面とapi
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#相互評価
 */
export const settlementRoutes = new Hono<AppEnv>()
  .query(
    "/settlements/:settlementId",
    describeRoute({
      operationId: "getSettlement",
      summary: "Get a settlement",
      responses: {
        ...documentSuccess(
          200,
          "The settlement, for the seller, a winner, or the buyer.",
          dataResponseSchema(settlementSchema),
        ),
        ...documentProblems("RESOURCE_NOT_FOUND", "VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    async (c) =>
      successResponse<Settlement>(
        c,
        toSettlement(
          await getSettlement(c.var.dependencies, {
            settlementId: c.req.param("settlementId"),
            viewerUserId: c.var.viewer.userId,
          }),
        ),
      ),
  )
  .put(
    "/settlements/:settlementId/winners/:winnerUserId/review",
    describeRoute({
      operationId: "replaceReview",
      summary: "Create or replace the user's review of the other party",
      responses: {
        ...documentSuccess(200, "The saved review.", dataResponseSchema(reviewSchema)),
        ...documentProblems("RESOURCE_NOT_FOUND", "VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", replaceReviewRequestSchema),
    async (c) =>
      successResponse<Review>(
        c,
        await replaceReview(c.var.dependencies, {
          settlementId: c.req.param("settlementId"),
          winnerUserId: c.req.param("winnerUserId"),
          viewerUserId: c.var.viewer.userId,
          ...c.req.valid("json"),
        }),
      ),
  );

// --------------------------------------------------

type SettlementView = Awaited<ReturnType<typeof getSettlement>>;

function toSettlement({ debitedAt, winners, ...settlement }: SettlementView): Settlement {
  return {
    ...settlement,
    debitedAt: debitedAt && debitedAt.toISOString(),
    winners: winners.map(({ unitPrice, components, review, receivedReview, ...winner }) => ({
      ...winner,
      unitPrice: normalizeAmount(unitPrice),
      components: components.map(({ requiredAmount, ...component }) => ({
        ...component,
        requiredAmount: normalizeAmount(requiredAmount),
      })),
      review: toReview(review),
      receivedReview: toReview(receivedReview),
    })),
  };
}

function toReview(review: SettlementView["winners"][number]["review"]) {
  return review && { rating: review.rating, comment: review.comment };
}
