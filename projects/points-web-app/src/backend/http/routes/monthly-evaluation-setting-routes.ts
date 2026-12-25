import { type Context, Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  type MonthlyEvaluationPreview,
  monthlyEvaluationPreviewBodySchema,
  type MonthlyEvaluationSettingResult,
  monthlyEvaluationSettingResultBodySchema,
} from "../../../shared/contracts/monthly-evaluation-setting";
import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import { MONTHLY_EVALUATION_SETTING_ITEM_LIMIT } from "../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
import type { IdempotencyDependencies } from "../../usecases/idempotency/execute-idempotently";
import type { MonthlyEvaluationSettingPlanningDependencies } from "../../usecases/monthly-evaluation-settings/plan-monthly-evaluation-settings";
import { previewMonthlyEvaluationSettings } from "../../usecases/monthly-evaluation-settings/preview-monthly-evaluation-settings";
import {
  monthlyEvaluationSettingResponseOf,
  updateMonthlyEvaluationSettings,
} from "../../usecases/monthly-evaluation-settings/update-monthly-evaluation-settings";
import type { EvaluationCriterionRepository } from "../../usecases/ports/evaluation-criterion-repository";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import type { MonthlyEvaluationSettingRepository } from "../../usecases/ports/monthly-evaluation-setting-repository";
import type { TargetAdminRepository } from "../../usecases/ports/target-admin-repository";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { jsonResponse, problemResponses, requestValidator, VALIDATION_PROBLEMS } from "../openapi";
import { amountSchema, evaluationMonthSchema } from "../request-schemas";
import { pageResponse, successResponse } from "../success-response";

/**
 * 月別設定の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先と続きの依存は作成関数で受け取る。
 */
export interface MonthlyEvaluationSettingRouteDependencies {
  createEvaluationCriterionRepository: (env: Env) => EvaluationCriterionRepository;
  createTargetAdminRepository: (env: Env) => TargetAdminRepository;
  createMonthlyEvaluationSettingRepository: (env: Env) => MonthlyEvaluationSettingRepository;
  createIdempotencyDependencies: (env: Env, logContext: AuditContext) => IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * 競合の検査に使う、既存の設定の`version`。
 * 新規の設定では`null`とする。
 */
const expectedVersionSchema = v.nullable(v.pipe(v.number(), v.safeInteger(), v.minValue(1)));

/**
 * 試算・確定する1か月。
 * 直接評価は代用元と係数を受け付けず、代用評価は係数を必須とする。
 * 代用評価で代用元を省略した月は、今の代用元のままとする。
 * 係数は、金額の文字列と同じ書式・桁数の符号付きの値とする。
 */
const itemSchema = v.variant("evaluationMode", [
  v.object({
    evaluationMonth: evaluationMonthSchema,
    evaluationMode: v.literal("DIRECT"),
    sourceEvaluationCriterionId: v.optional(v.never()),
    coefficient: v.optional(v.never()),
    expectedVersion: expectedVersionSchema,
  }),
  v.object({
    evaluationMonth: evaluationMonthSchema,
    evaluationMode: v.literal("SUBSTITUTION"),
    sourceEvaluationCriterionId: v.optional(v.pipe(v.string(), v.nonEmpty())),
    coefficient: amountSchema,
    expectedVersion: expectedVersionSchema,
  }),
]);

/**
 * 1〜12か月の`items`。
 * 同じ月を重ねて指定できず、重ねて指定した2件目以降の要素を入力エラーの項目とする。
 */
const itemsSchema = v.pipe(
  v.array(itemSchema),
  v.minLength(1),
  v.maxLength(MONTHLY_EVALUATION_SETTING_ITEM_LIMIT),
  v.checkItems(
    (item, index, items) =>
      items.findIndex((other) => other.evaluationMonth === item.evaluationMonth) === index,
    "EVALUATION_MONTH_DUPLICATED",
  ),
);

/**
 * 試算が受け付ける本文。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidmonthly-evaluation-settingspreview
 */
const previewSchema = v.object({
  items: itemsSchema,
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
});

/**
 * 確定が受け付ける本文。
 * 試算と同じ`items`に、試算で受け取った`validationHash`を加える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1evaluation-criteriaevaluationcriterionidmonthly-evaluation-settings
 */
const commitSchema = v.object({
  items: itemsSchema,
  validationHash: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)),
});

/**
 * 月別設定の試算と確定の経路を作る。
 * どちらも付与先の軸の管理者か`appAdmin`の本人認証とし、確定だけ`Idempotency-Key`を求める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価代用のapi
 * @see ./monthly-evaluation-setting-routes.worker.test.ts
 */
export function createMonthlyEvaluationSettingRoutes(
  dependencies: MonthlyEvaluationSettingRouteDependencies,
) {
  const planningOf = <E extends V1Env>(
    c: Context<E>,
  ): MonthlyEvaluationSettingPlanningDependencies & {
    monthlySettings: MonthlyEvaluationSettingRepository;
  } => ({
    criteria: dependencies.createEvaluationCriterionRepository(c.env),
    admins: dependencies.createTargetAdminRepository(c.env),
    monthlySettings: dependencies.createMonthlyEvaluationSettingRepository(c.env),
    clock: Date.now,
  });
  return new Hono<V1Env>()
    .query(
      "/evaluation-criteria/:evaluationCriterionId/monthly-evaluation-settings/preview",
      describeRoute({
        operationId: "previewMonthlyEvaluationSettings",
        summary: "Preview monthly evaluation settings",
        responses: {
          200: jsonResponse(
            "The calculated changes to confirm",
            monthlyEvaluationPreviewBodySchema,
          ),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The evaluation criterion or a source evaluation criterion does not exist",
            409: "Version conflict, the source is not confirmed, or a monthly evaluation is in progress",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      jsonBody(),
      requestValidator("json", previewSchema, validationHook),
      async (c) => {
        const { items, page } = c.req.valid("json");
        const { preview, pageInfo } = await previewMonthlyEvaluationSettings(planningOf(c), {
          actorId: sessionUserOf(c).id,
          evaluationCriterionId: c.req.param("evaluationCriterionId"),
          items,
          page,
        });
        return pageResponse<MonthlyEvaluationPreview>(c, preview, pageInfo);
      },
    )
    .patch(
      "/evaluation-criteria/:evaluationCriterionId/monthly-evaluation-settings",
      describeRoute({
        operationId: "updateMonthlyEvaluationSettings",
        summary: "Update monthly evaluation settings",
        responses: {
          200: jsonResponse(
            "The updated settings and the progress",
            monthlyEvaluationSettingResultBodySchema,
          ),
          201: jsonResponse(
            "The settings including a new month and the progress",
            monthlyEvaluationSettingResultBodySchema,
          ),
          ...problemResponses({
            400: "Malformed request or Idempotency-Key required",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The evaluation criterion or a source evaluation criterion does not exist",
            409: "Confirmation changed, version conflict, the source is not confirmed, a monthly evaluation is in progress, or Idempotency-Key reused",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      jsonBody(),
      requestValidator("json", commitSchema, validationHook),
      requireIdempotencyKey,
      async (c) => {
        const body = c.req.valid("json");
        const actorId = sessionUserOf(c).id;
        const evaluationCriterionId = c.req.param("evaluationCriterionId");
        const result = await updateMonthlyEvaluationSettings(
          {
            ...planningOf(c),
            idempotency: dependencies.createIdempotencyDependencies(c.env, auditContextOf(c)),
            logWriter: dependencies.logWriter,
          },
          {
            actorId,
            evaluationCriterionId,
            items: body.items,
            validationHash: body.validationHash,
            request: {
              scope: {
                owner: { userId: actorId },
                operation: "MONTHLY_EVALUATION_SETTING_COMMIT",
                idempotencyKey: c.var.idempotencyKey,
              },
              requestHash: await hashCanonicalJson({ evaluationCriterionId, ...body }),
              now: Date.now(),
            },
            audit: { environment: c.env.APP_ENV, requestId: c.var.requestId },
          },
        );
        return successResponse<MonthlyEvaluationSettingResult>(
          c,
          monthlyEvaluationSettingResponseOf(result),
          result.status,
        );
      },
    );
}
