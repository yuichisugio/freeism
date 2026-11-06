import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import * as v from "valibot";

import {
  type TargetRevision,
  targetRevisionBodySchema,
} from "../../../shared/contracts/managed-target";
import {
  type EvaluationCriterionDetail,
  evaluationCriterionBodySchema,
} from "../../../shared/contracts/evaluation-criterion";
import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import { createEvaluationCriterion } from "../../usecases/evaluation-criteria/create-evaluation-criterion";
import { deleteEvaluationCriterion } from "../../usecases/evaluation-criteria/delete-evaluation-criterion";
import { getEvaluationCriterion } from "../../usecases/evaluation-criteria/get-evaluation-criterion";
import { updateEvaluationCriterion } from "../../usecases/evaluation-criteria/update-evaluation-criterion";
import type { IdempotencyDependencies } from "../../usecases/idempotency/execute-idempotently";
import type { EvaluationCriterionRepository } from "../../usecases/ports/evaluation-criterion-repository";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import type { MonthlyEvaluationSettingRepository } from "../../usecases/ports/monthly-evaluation-setting-repository";
import type { NotificationRepository } from "../../usecases/ports/notification-repository";
import type { TargetAdminRepository } from "../../usecases/ports/target-admin-repository";
import type { UserRepository } from "../../usecases/ports/user-repository";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { optionalReadScope, requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { jsonResponse, problemResponses, requestValidator, VALIDATION_PROBLEMS } from "../openapi";
import {
  evaluationCriterionDescriptionSchema,
  evaluationCriterionNameSchema,
} from "../../../shared/schemas/managed-target";
import { deleteQuerySchema, evaluationMonthSchema } from "../request-schemas";
import {
  evaluationCriterionCreateSchema,
  evaluationCriterionSettingEntries,
} from "../schemas/settings-schemas";
import { pageResponse, successResponse } from "../success-response";

/**
 * 評価軸の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface EvaluationCriterionRouteDependencies {
  createEvaluationCriterionRepository: (env: Env) => EvaluationCriterionRepository;
  createTargetAdminRepository: (env: Env) => TargetAdminRepository;
  createUserRepository: (env: Env) => UserRepository;
  createMonthlyEvaluationSettingRepository: (env: Env) => MonthlyEvaluationSettingRepository;
  createNotificationRepository: (env: Env) => NotificationRepository;
  createIdempotencyDependencies: (env: Env, logContext: AuditContext) => IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * 評価軸の更新が受け付ける本文。
 * `expectedVersion`のほかに、1つ以上の設定の項目を持つ。
 * 省いた項目は出力に含めないため、送った項目の数で判定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1evaluation-criteriaevaluationcriterionid
 */
const patchSchema = v.pipe(
  v.object({
    expectedVersion: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    name: v.optional(evaluationCriterionNameSchema),
    description: v.optional(evaluationCriterionDescriptionSchema),
    ...evaluationCriterionSettingEntries,
  }),
  v.minEntries(2),
);

/**
 * 評価軸の詳細の取得が受け付ける本文。
 */
const querySchema = v.object({
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
  evaluationMonth: v.optional(evaluationMonthSchema),
});

/**
 * 評価軸の作成・詳細の取得・更新・完全削除の経路を作る。
 * 作成はログインした利用者が、更新・完全削除はその軸の管理者または`appAdmin`が行う。
 * 詳細の取得は任意の本人認証とし、管理者と`appAdmin`には管理用の範囲を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除のapi
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 * @see ./evaluation-criterion-routes.worker.test.ts
 */
export function createEvaluationCriterionRoutes(
  dependencies: EvaluationCriterionRouteDependencies,
) {
  const managementOf = (env: Env) => ({
    criteria: dependencies.createEvaluationCriterionRepository(env),
    admins: dependencies.createTargetAdminRepository(env),
    logWriter: dependencies.logWriter,
  });
  return new Hono<V1Env>()
    .post(
      "/evaluation-criteria",
      describeRoute({
        operationId: "createEvaluationCriterion",
        summary: "Create an evaluation criterion",
        responses: {
          201: jsonResponse("The created evaluation criterion", targetRevisionBodySchema),
          ...problemResponses({
            400: "Malformed request or Idempotency-Key required",
            403: "Insufficient scope, account closed, or request origin rejected",
            409: "Idempotency-Key reused",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:edit"),
      jsonBody(),
      requestValidator("json", evaluationCriterionCreateSchema, validationHook),
      requireIdempotencyKey,
      async (c) => {
        const draft = c.req.valid("json");
        const actorId = sessionUserOf(c).id;
        const result = await createEvaluationCriterion(
          {
            criteria: dependencies.createEvaluationCriterionRepository(c.env),
            idempotency: dependencies.createIdempotencyDependencies(c.env, auditContextOf(c)),
            logWriter: dependencies.logWriter,
          },
          {
            actorId,
            draft,
            request: {
              scope: {
                owner: { userId: actorId },
                operation: "EVALUATION_CRITERION_CREATE",
                idempotencyKey: c.var.idempotencyKey,
              },
              requestHash: await hashCanonicalJson(draft),
              now: Date.now(),
            },
            audit: auditContextOf(c),
          },
        );
        return successResponse<TargetRevision>(c, result.data, result.status);
      },
    )
    .query(
      "/evaluation-criteria/:evaluationCriterionId",
      describeRoute({
        operationId: "getEvaluationCriterion",
        summary: "Get an evaluation criterion",
        responses: {
          200: {
            description: "The evaluation criterion and a page of its monthly evaluation settings",
            content: { "application/json": { schema: resolver(evaluationCriterionBodySchema) } },
          },
          ...problemResponses({
            400: "Malformed request",
            404: "The evaluation criterion does not exist, or is private and the viewer cannot manage it",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      optionalReadScope,
      jsonBody(),
      requestValidator("json", querySchema, validationHook),
      async (c) => {
        const { view, pageInfo } = await getEvaluationCriterion(
          {
            ...managementOf(c.env),
            users: dependencies.createUserRepository(c.env),
            monthlySettings: dependencies.createMonthlyEvaluationSettingRepository(c.env),
          },
          {
            id: c.req.param("evaluationCriterionId"),
            viewerId: c.var.sessionUser?.id ?? null,
            ...c.req.valid("json"),
          },
        );
        return pageResponse<EvaluationCriterionDetail>(c, view, pageInfo);
      },
    )
    .patch(
      "/evaluation-criteria/:evaluationCriterionId",
      describeRoute({
        operationId: "updateEvaluationCriterion",
        summary: "Update an evaluation criterion",
        responses: {
          200: jsonResponse("The updated evaluation criterion", targetRevisionBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The evaluation criterion does not exist",
            409: "Version conflict",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      jsonBody(),
      requestValidator("json", patchSchema, validationHook),
      async (c) => {
        const { expectedVersion, ...patch } = c.req.valid("json");
        return successResponse<TargetRevision>(
          c,
          await updateEvaluationCriterion(managementOf(c.env), {
            id: c.req.param("evaluationCriterionId"),
            actorId: sessionUserOf(c).id,
            expectedVersion,
            patch,
            audit: auditContextOf(c),
          }),
        );
      },
    )
    .delete(
      "/evaluation-criteria/:evaluationCriterionId",
      describeRoute({
        operationId: "deleteEvaluationCriterion",
        summary: "Delete an evaluation criterion",
        responses: {
          204: { description: "Deleted the evaluation criterion" },
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The evaluation criterion does not exist",
            409: "Version conflict or the evaluation criterion is in use",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      requestValidator("query", deleteQuerySchema, validationHook),
      async (c) => {
        await deleteEvaluationCriterion(managementOf(c.env), {
          id: c.req.param("evaluationCriterionId"),
          actorId: sessionUserOf(c).id,
          expectedVersion: c.req.valid("query").expectedVersion,
          audit: auditContextOf(c),
        });
        return c.body(null, 204);
      },
    );
}
