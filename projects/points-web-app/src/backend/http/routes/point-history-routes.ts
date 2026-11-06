import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import * as v from "valibot";

import {
  POINT_HISTORY_KINDS,
  pointHistoryBodySchema,
  type PointHistoryItem,
} from "../../../shared/contracts/point-history";
import { idSchema } from "../../../shared/schemas/common";
import { listPointHistory } from "../../usecases/point-history/list-point-history";
import type { PointHistoryRepository } from "../../usecases/ports/point-history-repository";
import type { UserRepository } from "../../usecases/ports/user-repository";
import type { V1Env } from "../api-env";
import { optionalReadScope } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { problemResponses, requestValidator } from "../openapi";
import { pageResponse } from "../success-response";

/**
 * 利用者の履歴の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface PointHistoryRouteDependencies {
  createUserRepository: (env: Env) => UserRepository;
  createPointHistoryRepository: (env: Env) => PointHistoryRepository;
}

/**
 * 利用者の履歴の取得が受け付ける本文。
 * 操作の種類・評価軸・増減対象の初回履歴IDで絞り込める。
 */
const historySchema = v.object({
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
  kind: v.optional(v.picklist(POINT_HISTORY_KINDS)),
  evaluationCriterionId: v.optional(v.pipe(v.string(), v.nonEmpty())),
  firstLedgerEntryId: v.optional(idSchema),
});

/**
 * 利用者の履歴の取得の経路を作る。
 * 任意の本人認証とし、本人には公開設定によらず全部の履歴を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1usersuseridhistory
 * @see ./point-history-routes.worker.test.ts
 */
export function createPointHistoryRoutes({
  createUserRepository,
  createPointHistoryRepository,
}: PointHistoryRouteDependencies) {
  return new Hono<V1Env>().query(
    "/users/:userId/history",
    describeRoute({
      operationId: "listPointHistory",
      summary: "List the point history of a user",
      responses: {
        200: {
          description: "A page of the point history within the range the viewer can see",
          content: { "application/json": { schema: resolver(pointHistoryBodySchema) } },
        },
        ...problemResponses({
          400: "Malformed request",
          401: "Invalid access token",
          404: "The user does not exist, has closed the account, or has a private profile or history",
          413: "Request body too large",
          415: "Content type unsupported",
          422: "Validation failed",
          429: "Rate limited",
        }),
      },
    }),
    optionalReadScope,
    jsonBody(),
    requestValidator("json", historySchema, validationHook),
    async (c) => {
      const { items, pageInfo } = await listPointHistory(
        { users: createUserRepository(c.env), pointHistory: createPointHistoryRepository(c.env) },
        {
          ...c.req.valid("json"),
          userId: c.req.param("userId"),
          viewerId: c.var.sessionUser?.id ?? null,
        },
      );
      return pageResponse<PointHistoryItem[]>(c, items, pageInfo);
    },
  );
}
