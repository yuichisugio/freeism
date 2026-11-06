import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import { createExchange } from "../../usecases/exchanges/create-exchange";
import type { ExchangeRequest } from "../../usecases/exchanges/plan-exchange";
import { previewExchange } from "../../usecases/exchanges/preview-exchange";
import type { IdempotencyDependencies } from "../../usecases/idempotency/execute-idempotently";
import type { ExchangeRepository } from "../../usecases/ports/exchange-repository";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { requestValidator } from "../openapi";
import { positiveAmountSchema } from "../request-schemas";
import { successResponse } from "../success-response";

/**
 * 本人の交換の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先と冪等性の依存は作成関数で受け取る。
 */
export interface ExchangeRouteDependencies {
  createExchangeRepository: (env: Env) => ExchangeRepository;
  createIdempotencyDependencies: (env: Env, logContext: AuditContext) => IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * 評価軸のID。
 */
const criterionIdSchema = v.pipe(v.string(), v.nonEmpty());

/**
 * 確認と確定で共通の本文の項目。
 */
const exchangeEntries = {
  sourceEvaluationCriterionId: criterionIdSchema,
  targetEvaluationCriterionId: criterionIdSchema,
  sourceAmount: v.optional(positiveAmountSchema),
  targetAmount: v.optional(positiveAmountSchema),
};

/**
 * 交換元と同じ交換先の、入力エラーのコード。
 */
const SAME_CRITERION_CODE = "EXCHANGE_SAME_EVALUATION_CRITERION";

/**
 * 消費上限と希望最低受取額の両方の指定・両方の省略の、入力エラーのコード。
 */
const AMOUNT_REQUIRED_CODE = "SOURCE_OR_TARGET_AMOUNT_REQUIRED";

/**
 * 交換元と交換先が違う軸かを判定する。
 */
function isDifferentPair(body: {
  sourceEvaluationCriterionId: string;
  targetEvaluationCriterionId: string;
}): boolean {
  return body.sourceEvaluationCriterionId !== body.targetEvaluationCriterionId;
}

/**
 * 消費上限と希望最低受取額の、どちらか一方だけを指定したかを判定する。
 */
function hasOneAmount(body: { sourceAmount?: unknown; targetAmount?: unknown }): boolean {
  return (body.sourceAmount === undefined) !== (body.targetAmount === undefined);
}

/**
 * 確認が受け付ける本文。
 * 交換元と同じ交換先は交換先の項目の誤りとし、消費上限と希望最低受取額はどちらか一方だけを受け付ける。
 * 単位の倍数は評価軸の現在の最小単位で決まるため、ユースケースで検査する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meexchangespreview
 */
const previewSchema = v.pipe(
  v.object(exchangeEntries),
  v.forward(
    v.check((body) => isDifferentPair(body), SAME_CRITERION_CODE),
    ["targetEvaluationCriterionId"],
  ),
  v.check((body) => hasOneAmount(body), AMOUNT_REQUIRED_CODE),
);

/**
 * 確定が受け付ける本文。
 * 確認と同じ項目と検査に、確認で受け取った`validationHash`を加える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1meexchanges
 */
const commitSchema = v.pipe(
  v.object({ ...exchangeEntries, validationHash: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/)) }),
  v.forward(
    v.check((body) => isDifferentPair(body), SAME_CRITERION_CODE),
    ["targetEvaluationCriterionId"],
  ),
  v.check((body) => hasOneAmount(body), AMOUNT_REQUIRED_CODE),
);

/**
 * 本人の交換の確認と確定の経路を作る。
 * どちらも本人認証とし、確定だけ`Idempotency-Key`を求める。
 * 退会済みの本人は、共通の前処理が拒否する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換のapi
 * @see ./exchange-routes.worker.test.ts
 */
export function createExchangeRoutes(dependencies: ExchangeRouteDependencies) {
  return new Hono<V1Env>()
    .query(
      "/me/exchanges/preview",
      describeRoute({ operationId: "previewExchange", summary: "Preview an exchange" }),
      requireScope("points:edit"),
      jsonBody(),
      requestValidator("json", previewSchema, validationHook),
      async (c) => {
        const preview = await previewExchange(dependencies.createExchangeRepository(c.env), {
          userId: sessionUserOf(c).id,
          request: exchangeRequestOf(c.req.valid("json")),
        });
        return successResponse(c, preview);
      },
    )
    .post(
      "/me/exchanges",
      describeRoute({ operationId: "createExchange", summary: "Create an exchange" }),
      requireScope("points:edit"),
      jsonBody(),
      requestValidator("json", commitSchema, validationHook),
      requireIdempotencyKey,
      async (c) => {
        const body = c.req.valid("json");
        const userId = sessionUserOf(c).id;
        const result = await createExchange(
          {
            exchanges: dependencies.createExchangeRepository(c.env),
            idempotency: dependencies.createIdempotencyDependencies(c.env, auditContextOf(c)),
            logWriter: dependencies.logWriter,
            clock: Date.now,
          },
          {
            userId,
            request: exchangeRequestOf(body),
            validationHash: body.validationHash,
            idempotentRequest: {
              scope: {
                owner: { userId },
                operation: "EXCHANGE_COMMIT",
                idempotencyKey: c.var.idempotencyKey,
              },
              requestHash: await hashCanonicalJson(body),
              now: Date.now(),
            },
            audit: { environment: c.env.APP_ENV, requestId: c.var.requestId },
          },
        );
        return successResponse(c, result.data, result.status);
      },
    );
}

// --------------------------------------------------

/**
 * 検証した本文を、指定した金額の基準を持つ交換の要求にする。
 */
function exchangeRequestOf({
  sourceEvaluationCriterionId,
  targetEvaluationCriterionId,
  sourceAmount,
  targetAmount,
}: v.InferOutput<typeof previewSchema>): ExchangeRequest {
  return {
    sourceEvaluationCriterionId,
    targetEvaluationCriterionId,
    input:
      sourceAmount === undefined
        ? { basis: "TARGET_AMOUNT", amount: targetAmount! }
        : { basis: "SOURCE_AMOUNT", amount: sourceAmount },
  };
}
