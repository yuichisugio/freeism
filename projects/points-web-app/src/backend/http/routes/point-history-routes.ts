import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import { POINT_HISTORY_KINDS } from "../../domain/points/point-history";
import { listPointHistory } from "../../usecases/point-history/list-point-history";
import type { PointHistoryRepository } from "../../usecases/ports/point-history-repository";
import type { UserRepository } from "../../usecases/ports/user-repository";
import type { V1Env } from "../api-env";
import { optionalReadScope } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { requestValidator } from "../openapi";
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
 * 操作の種類と評価軸で絞り込める。
 */
const historySchema = v.object({
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
  kind: v.optional(v.picklist(POINT_HISTORY_KINDS)),
  evaluationCriterionId: v.optional(v.pipe(v.string(), v.nonEmpty())),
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
    describeRoute({ operationId: "listPointHistory", summary: "List the point history of a user" }),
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
      return pageResponse(c, items, pageInfo);
    },
  );
}
