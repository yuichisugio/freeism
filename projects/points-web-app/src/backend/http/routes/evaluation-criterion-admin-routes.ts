import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import { type Admin, adminBodySchema } from "../../../shared/contracts/person";
import { addEvaluationCriterionAdmin } from "../../usecases/evaluation-criteria/add-evaluation-criterion-admin";
import { removeEvaluationCriterionAdmin } from "../../usecases/evaluation-criteria/remove-evaluation-criterion-admin";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { jsonResponse, problemResponses, requestValidator, VALIDATION_PROBLEMS } from "../openapi";
import { successResponse } from "../success-response";
import type { EvaluationCriterionRouteDependencies } from "./evaluation-criterion-routes";

/**
 * 管理者の追加が受け付ける本文。
 */
const addAdminSchema = v.object({ userId: v.pipe(v.string(), v.nonEmpty()) });

/**
 * 評価軸の管理者の追加・解除・退出の経路を作る。
 * どの経路も、その軸の管理者または`appAdmin`が行い、`Idempotency-Key`・`version`を使わない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1evaluation-criteriaevaluationcriterionidadmins
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1evaluation-criteriaevaluationcriterionidadminsuserid
 * @see ./evaluation-criterion-admin-routes.worker.test.ts
 */
export function createEvaluationCriterionAdminRoutes({
  createEvaluationCriterionRepository,
  createTargetAdminRepository,
  createNotificationRepository,
  logWriter,
}: Pick<
  EvaluationCriterionRouteDependencies,
  | "createEvaluationCriterionRepository"
  | "createTargetAdminRepository"
  | "createNotificationRepository"
  | "logWriter"
>) {
  const dependenciesOf = (env: Env) => ({
    criteria: createEvaluationCriterionRepository(env),
    admins: createTargetAdminRepository(env),
    notifications: createNotificationRepository(env),
    logWriter,
  });
  return new Hono<V1Env>()
    .post(
      "/evaluation-criteria/:evaluationCriterionId/admins",
      describeRoute({
        operationId: "addEvaluationCriterionAdmin",
        summary: "Add an evaluation criterion admin",
        responses: {
          200: jsonResponse("The user is already an admin", adminBodySchema),
          201: jsonResponse("The added admin", adminBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The evaluation criterion or the user does not exist",
            409: "The evaluation criterion cannot have more admins, or the user cannot be an admin",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      jsonBody(),
      requestValidator("json", addAdminSchema, validationHook),
      async (c) => {
        const { admin, created } = await addEvaluationCriterionAdmin(dependenciesOf(c.env), {
          id: c.req.param("evaluationCriterionId"),
          actorId: sessionUserOf(c).id,
          userId: c.req.valid("json").userId,
          audit: auditContextOf(c),
        });
        return successResponse<Admin>(c, admin, created ? 201 : 200);
      },
    )
    .delete(
      "/evaluation-criteria/:evaluationCriterionId/admins/:userId",
      describeRoute({
        operationId: "removeEvaluationCriterionAdmin",
        summary: "Remove an evaluation criterion admin",
        responses: {
          204: { description: "Removed the admin" },
          ...problemResponses({
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The evaluation criterion or the admin does not exist",
          }),
        },
      }),
      requireScope("points:admin"),
      async (c) => {
        await removeEvaluationCriterionAdmin(dependenciesOf(c.env), {
          id: c.req.param("evaluationCriterionId"),
          actorId: sessionUserOf(c).id,
          userId: c.req.param("userId"),
          audit: auditContextOf(c),
        });
        return c.body(null, 204);
      },
    );
}
