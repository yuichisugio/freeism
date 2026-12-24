import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { emptyRequestSchema } from "../../../shared/contracts/requests.ts";
import { dataResponseSchema } from "../../../shared/contracts/responses.ts";
import { type Settlement, settlementSchema } from "../../../shared/contracts/settlements.ts";
import { normalizeAmount } from "../../../shared/utils/amount.ts";
import { getSettlement } from "../../usecases/get-settlement.ts";
import type { AppEnv } from "../app-env.ts";
import { requireCookieSession } from "../auth/viewer-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { successResponse } from "../responses.ts";

/**
 * 精算のAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#精算の画面とapi
 */
export const settlementRoutes = new Hono<AppEnv>().query(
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
