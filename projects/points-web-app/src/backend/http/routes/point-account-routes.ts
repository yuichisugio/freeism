import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import * as v from "valibot";

import {
  type PointBalance,
  pointBadgeSchema,
  pointBalancesBodySchema,
} from "../../../shared/contracts/point-balances";
import { POINT_AMOUNT_METRICS } from "../../domain/points/point-account";
import { getPointBadge } from "../../usecases/point-accounts/get-point-badge";
import { listPointBalances } from "../../usecases/point-accounts/list-point-balances";
import type { PointAccountRepository } from "../../usecases/ports/point-account-repository";
import type { UserRepository } from "../../usecases/ports/user-repository";
import type { V1Env } from "../api-env";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import {
  jsonResponse,
  NO_SECURITY,
  problemResponses,
  requestValidator,
  VALIDATION_PROBLEMS,
} from "../openapi";
import { successResponse } from "../success-response";

/**
 * 本人の残高一覧とバッジの経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface PointAccountRouteDependencies {
  createUserRepository: (env: Env) => UserRepository;
  createPointAccountRepository: (env: Env) => PointAccountRepository;
}

/**
 * 本人の残高一覧が受け付ける本文`{}`。
 */
const emptyBodySchema = v.object({});

/**
 * バッジが受け付けるクエリ。
 * 指標を省略した場合は、累計評価額とする。
 */
const badgeQuerySchema = v.object({
  metric: v.optional(v.picklist(POINT_AMOUNT_METRICS), "EVALUATION_TOTAL"),
});

/**
 * 本人の残高一覧と、公開された金額のバッジの経路を作る。
 * 残高一覧は本人認証を求め、バッジは認証なしで公開条件だけで判定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人の残高一覧api
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#get-apiv1usersuseridpointsevaluationcriterionidbadge
 * @see ./point-account-routes.worker.test.ts
 */
export function createPointAccountRoutes({
  createUserRepository,
  createPointAccountRepository,
}: PointAccountRouteDependencies) {
  return (
    new Hono<V1Env>()
      .query(
        "/me/point-balances",
        describeRoute({
          operationId: "listPointBalances",
          summary: "List my point balances",
          responses: {
            200: {
              description: "Balances of all evaluation criteria in ascending order of the ID",
              content: { "application/json": { schema: resolver(pointBalancesBodySchema) } },
            },
            ...problemResponses({
              400: "Malformed request",
              403: "Insufficient scope or account closed",
              ...VALIDATION_PROBLEMS,
            }),
          },
        }),
        requireScope("points:read"),
        jsonBody(),
        requestValidator("json", emptyBodySchema, validationHook),
        async (c) =>
          successResponse<PointBalance[]>(
            c,
            await listPointBalances(createPointAccountRepository(c.env), sessionUserOf(c).id),
          ),
      )
      // Shields.io専用の本文とし、成功の本文を`data`・`meta`で囲まない。
      .get(
        "/users/:userId/points/:evaluationCriterionId/badge",
        describeRoute({
          operationId: "getPublicPointBadge",
          summary: "Get a public point badge",
          description:
            "Returns the badge in the endpoint format of Shields.io, not wrapped in data and meta.",
          security: NO_SECURITY,
          responses: {
            200: jsonResponse("The badge of the public amount", pointBadgeSchema),
            ...problemResponses({
              404: "The user, the account, or the amount is not public",
              ...VALIDATION_PROBLEMS,
            }),
          },
        }),
        requestValidator("query", badgeQuerySchema, validationHook),
        async (c) =>
          c.json(
            await getPointBadge(
              {
                users: createUserRepository(c.env),
                pointAccounts: createPointAccountRepository(c.env),
              },
              {
                userId: c.req.param("userId"),
                evaluationCriterionId: c.req.param("evaluationCriterionId"),
                metric: c.req.valid("query").metric,
              },
            ),
          ),
      )
  );
}
