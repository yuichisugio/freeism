import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  type PointsProvider,
  pointsProviderSchema,
} from "../../../shared/contracts/points-providers.ts";
import { emptyRequestSchema } from "../../../shared/contracts/requests.ts";
import { dataResponseSchema } from "../../../shared/contracts/responses.ts";
import { listPointsProviders } from "../../usecases/list-points-providers.ts";
import type { AppEnv } from "../app-env.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { successResponse } from "../responses.ts";

/**
 * Pointsの接続先のAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携と残高のapi
 */
export const pointsProviderRoutes = new Hono<AppEnv>().query(
  "/points-providers",
  describeRoute({
    operationId: "listPointsProviders",
    summary: "List the Points providers",
    responses: {
      ...documentSuccess(
        200,
        "All configured Points providers.",
        dataResponseSchema(v.array(pointsProviderSchema)),
      ),
      ...documentProblems("VALIDATION_FAILED"),
    },
  }),
  jsonBody(),
  requestValidator("json", emptyRequestSchema),
  (c) => successResponse<PointsProvider[]>(c, listPointsProviders(c.var.dependencies)),
);
