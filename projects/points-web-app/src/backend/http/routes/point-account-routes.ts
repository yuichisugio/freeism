import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import * as v from "valibot";

import { successBodySchema } from "../../../shared/contracts/success-body";
import { EVALUATION_CRITERION_STATUSES } from "../../domain/evaluation-criteria/evaluation-criterion";
import { POINT_AMOUNT_METRICS } from "../../domain/points/point-account";
import { getPointBadge } from "../../usecases/point-accounts/get-point-badge";
import { listPointBalances } from "../../usecases/point-accounts/list-point-balances";
import type { PointAccountRepository } from "../../usecases/ports/point-account-repository";
import type { UserRepository } from "../../usecases/ports/user-repository";
import type { V1Env } from "../api-env";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { NO_SECURITY, problemResponses, requestValidator } from "../openapi";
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
 * 本人の残高一覧の成功の本文。
 * 金額は、共通の書式の十進数の文字列とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#本人の残高一覧api
 */
const pointBalancesResponseSchema = successBodySchema(
  v.array(
    v.object({
      evaluationCriterionId: v.string(),
      name: v.string(),
      status: v.picklist(EVALUATION_CRITERION_STATUSES),
      minimumUnit: v.string(),
      balance: v.string(),
    }),
  ),
);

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
              content: { "application/json": { schema: resolver(pointBalancesResponseSchema) } },
            },
            ...problemResponses({
              400: "Malformed request",
              401: "Authentication required or invalid access token",
              403: "Insufficient scope or account closed",
              413: "Request body too large",
              415: "Content type unsupported",
              422: "Validation failed",
              429: "Rate limited",
            }),
          },
        }),
        requireScope("points:read"),
        jsonBody(),
        requestValidator("json", emptyBodySchema, validationHook),
        async (c) =>
          successResponse(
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
          security: NO_SECURITY,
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
