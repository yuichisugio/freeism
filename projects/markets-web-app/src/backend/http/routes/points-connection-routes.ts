import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  type PointBalance,
  pointBalanceSchema,
  type PointsConnection,
  pointsConnectionSchema,
  type PointsItem,
  pointsItemSchema,
  searchPointsItemsRequestSchema,
} from "../../../shared/contracts/points-connections.ts";
import { emptyRequestSchema } from "../../../shared/contracts/requests.ts";
import { dataResponseSchema, pageResponseSchema } from "../../../shared/contracts/responses.ts";
import { deletePointsConnection } from "../../usecases/delete-points-connection.ts";
import { listPointsBalances } from "../../usecases/list-points-balances.ts";
import { listPointsConnections } from "../../usecases/list-points-connections.ts";
import { searchPointsItems } from "../../usecases/search-points-items.ts";
import type { AppEnv } from "../app-env.ts";
import { requireCookieSession } from "../auth/viewer-middleware.ts";
import {
  completeAfterDisconnect,
  externalRequestTimeout,
} from "../middleware/external-request-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { pageResponse, successResponse } from "../responses.ts";

/**
 * 本人のPoints連携のAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携と残高のapi
 */
export const pointsConnectionRoutes = new Hono<AppEnv>()
  .query(
    "/me/points-connections",
    describeRoute({
      operationId: "listPointsConnections",
      summary: "List the user's Points connections",
      responses: {
        ...documentSuccess(
          200,
          "All Points connections of the user, including the ones that must be linked again.",
          dataResponseSchema(v.array(pointsConnectionSchema)),
        ),
        ...documentProblems("VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    async (c) =>
      successResponse<PointsConnection[]>(
        c,
        await listPointsConnections(c.var.dependencies, c.var.viewer),
      ),
  )
  .delete(
    "/me/points-connections/:pointsConnectionId",
    describeRoute({
      operationId: "deletePointsConnection",
      summary: "Unlink a Points connection",
      responses: {
        204: { description: "The connection no longer has access to Points." },
        ...documentProblems("RESOURCE_NOT_FOUND", "POINTS_UNLINK_BLOCKED"),
      },
    }),
    requireCookieSession,
    async (c) => {
      await deletePointsConnection(c.var.dependencies, {
        userId: c.var.viewer.userId,
        pointsConnectionId: c.req.param("pointsConnectionId"),
      });
      return c.body(null, 204);
    },
  )
  .query(
    "/me/points-connections/:pointsConnectionId/balances",
    describeRoute({
      operationId: "listPointsBalances",
      summary: "List the balances of a Points connection",
      responses: {
        ...documentSuccess(
          200,
          "Balances of all evaluation criteria that the Points user holds.",
          dataResponseSchema(v.array(pointBalanceSchema)),
        ),
        ...documentProblems(
          "POINTS_LINK_REQUIRED",
          "RESOURCE_NOT_FOUND",
          "VALIDATION_FAILED",
          "DEPENDENCY_UNAVAILABLE",
        ),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    externalRequestTimeout,
    completeAfterDisconnect,
    async (c) =>
      successResponse<PointBalance[]>(
        c,
        await listPointsBalances(c.var.dependencies, {
          userId: c.var.viewer.userId,
          pointsConnectionId: c.req.param("pointsConnectionId"),
        }),
      ),
  )
  .query(
    "/me/points-connections/:pointsConnectionId/search",
    describeRoute({
      operationId: "searchPointsItems",
      summary: "Search Points for items to sell for",
      responses: {
        ...documentSuccess(
          200,
          "A page of the active point packages and evaluation criteria visible to the Points user.",
          pageResponseSchema(pointsItemSchema),
        ),
        ...documentProblems(
          "POINTS_LINK_REQUIRED",
          "RESOURCE_NOT_FOUND",
          "VALIDATION_FAILED",
          "DEPENDENCY_UNAVAILABLE",
        ),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", searchPointsItemsRequestSchema),
    externalRequestTimeout,
    completeAfterDisconnect,
    async (c) =>
      pageResponse<PointsItem>(
        c,
        await searchPointsItems(c.var.dependencies, {
          userId: c.var.viewer.userId,
          pointsConnectionId: c.req.param("pointsConnectionId"),
          ...c.req.valid("json"),
        }),
      ),
  );
