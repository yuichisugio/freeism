import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  type EvaluationResult,
  evaluationResultsBodySchema,
} from "../../../shared/contracts/direct-evaluation";
import { listEvaluationResults } from "../../usecases/evaluation-results/list-evaluation-results";
import type { EvaluationResultRepository } from "../../usecases/ports/evaluation-result-repository";
import type { V1Env } from "../api-env";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { jsonResponse, problemResponses, requestValidator, VALIDATION_PROBLEMS } from "../openapi";
import { evaluationMonthSchema } from "../request-schemas";
import { pageResponse } from "../success-response";
import type { EvaluationCriterionRouteDependencies } from "./evaluation-criterion-routes";

/**
 * 評価結果一覧の経路が使う実装。
 * 権限の判定には、評価軸の経路と同じ保存先を使う。
 */
export type EvaluationResultRouteDependencies = Pick<
  EvaluationCriterionRouteDependencies,
  "createEvaluationCriterionRepository" | "createTargetAdminRepository"
> & {
  createEvaluationResultRepository: (env: Env) => EvaluationResultRepository;
};

/**
 * 評価結果一覧が受け付ける本文。
 * 評価対象月・初回履歴ID・操作者・初回の通信IDで絞り込める。
 */
const listSchema = v.object({
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
  evaluationMonth: v.optional(evaluationMonthSchema),
  firstLedgerEntryId: v.optional(v.pipe(v.string(), v.nonEmpty())),
  actorUserId: v.optional(v.pipe(v.string(), v.nonEmpty())),
  requestId: v.optional(v.pipe(v.string(), v.nonEmpty())),
});

/**
 * 評価結果一覧の経路を作る。
 * 対象軸の管理者または`appAdmin`の本人認証とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidevaluations
 * @see ./evaluation-result-routes.worker.test.ts
 */
export function createEvaluationResultRoutes({
  createEvaluationCriterionRepository,
  createTargetAdminRepository,
  createEvaluationResultRepository,
}: EvaluationResultRouteDependencies) {
  return new Hono<V1Env>().query(
    "/evaluation-criteria/:evaluationCriterionId/evaluations",
    describeRoute({
      operationId: "listEvaluations",
      summary: "List evaluations of an evaluation criterion",
      responses: {
        200: jsonResponse("A page of evaluations", evaluationResultsBodySchema),
        ...problemResponses({
          400: "Malformed request",
          403: "Insufficient scope, permission denied, account closed, or request origin rejected",
          404: "The evaluation criterion does not exist",
          ...VALIDATION_PROBLEMS,
        }),
      },
    }),
    requireScope("points:read"),
    jsonBody(),
    requestValidator("json", listSchema, validationHook),
    async (c) => {
      const { page, ...filters } = c.req.valid("json");
      const { items, pageInfo } = await listEvaluationResults(
        {
          criteria: createEvaluationCriterionRepository(c.env),
          admins: createTargetAdminRepository(c.env),
          evaluationResults: createEvaluationResultRepository(c.env),
        },
        {
          evaluationCriterionId: c.req.param("evaluationCriterionId"),
          actorId: sessionUserOf(c).id,
          page,
          filters,
        },
      );
      return pageResponse<EvaluationResult[]>(c, items, pageInfo);
    },
  );
}
