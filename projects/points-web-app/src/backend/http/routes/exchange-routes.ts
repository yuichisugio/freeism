import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import * as v from "valibot";

import {
  type ExchangePreview,
  exchangePreviewBodySchema,
  type ExchangeResult,
  exchangeResultBodySchema,
} from "../../../shared/contracts/exchange";
import {
  exchangeCommitRequestSchema,
  exchangePreviewRequestSchema,
} from "../../../shared/schemas/exchange";
import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import { parseAmount } from "../../domain/money/amount";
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
import { problemResponses, requestValidator } from "../openapi";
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
 * 確認が受け付ける本文。
 * 形と制約は画面と共通の定義とし、金額を十進数へ変える。
 * 単位の倍数は評価軸の現在の最小単位で決まるため、ユースケースで検査する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1meexchangespreview
 */
const previewSchema = v.pipe(exchangePreviewRequestSchema, v.transform(exchangeRequestOf));

/**
 * 確定が受け付ける本文。
 * 確認と同じ項目と検査に、確認で受け取った`validationHash`を加え、交換の要求と検証値に分ける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1meexchanges
 */
const commitSchema = v.pipe(
  exchangeCommitRequestSchema,
  v.transform(({ validationHash, ...request }) => ({
    request: exchangeRequestOf(request),
    validationHash,
  })),
);

/**
 * 確認の成功の応答。
 */
const previewResponse = {
  description: "The calculated exchange to confirm",
  content: { "application/json": { schema: resolver(exchangePreviewBodySchema) } },
};

/**
 * 確定の成功の応答。
 */
const commitResponse = {
  description: "The committed exchange",
  content: { "application/json": { schema: resolver(exchangeResultBodySchema) } },
};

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
      describeRoute({
        operationId: "previewExchange",
        summary: "Preview an exchange",
        responses: {
          200: previewResponse,
          ...problemResponses({
            400: "Malformed request",
            401: "Authentication required or invalid access token",
            403: "Insufficient scope, account closed, or request origin rejected",
            409: "Exchange disabled, exchange rate unavailable, or insufficient balance",
            413: "Request body too large",
            415: "Content type unsupported",
            422: "Validation failed",
            429: "Rate limited",
          }),
        },
      }),
      requireScope("points:edit"),
      jsonBody(),
      requestValidator("json", previewSchema, validationHook),
      async (c) => {
        const preview = await previewExchange(dependencies.createExchangeRepository(c.env), {
          userId: sessionUserOf(c).id,
          request: c.req.valid("json"),
        });
        return successResponse<ExchangePreview>(c, preview);
      },
    )
    .post(
      "/me/exchanges",
      describeRoute({
        operationId: "createExchange",
        summary: "Create an exchange",
        responses: {
          201: commitResponse,
          ...problemResponses({
            400: "Malformed request or Idempotency-Key required",
            401: "Authentication required or invalid access token",
            403: "Insufficient scope, account closed, or request origin rejected",
            409: "Confirmation changed, exchange disabled, exchange rate unavailable, insufficient balance, or Idempotency-Key reused",
            413: "Request body too large",
            415: "Content type unsupported",
            422: "Validation failed",
            429: "Rate limited",
          }),
        },
      }),
      requireScope("points:edit"),
      jsonBody(),
      requestValidator("json", commitSchema, validationHook),
      requireIdempotencyKey,
      async (c) => {
        const { request, validationHash } = c.req.valid("json");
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
            request,
            validationHash,
            idempotentRequest: {
              scope: {
                owner: { userId },
                operation: "EXCHANGE_COMMIT",
                idempotencyKey: c.var.idempotencyKey,
              },
              // 金額は十進数へ変えた値で照らし、同じ額の別の書き方を同じ要求とする。
              requestHash: await hashCanonicalJson({ request, validationHash }),
              now: Date.now(),
            },
            audit: { environment: c.env.APP_ENV, requestId: c.var.requestId },
          },
        );
        return successResponse<ExchangeResult>(c, result.data, result.status);
      },
    );
}

// --------------------------------------------------

/**
 * 検証した本文を、指定した金額の基準を持つ交換の要求にする。
 * 金額は十進数へ変える。
 */
function exchangeRequestOf({
  sourceEvaluationCriterionId,
  targetEvaluationCriterionId,
  sourceAmount,
  targetAmount,
}: v.InferOutput<typeof exchangePreviewRequestSchema>): ExchangeRequest {
  return {
    sourceEvaluationCriterionId,
    targetEvaluationCriterionId,
    input:
      sourceAmount === undefined
        ? { basis: "TARGET_AMOUNT", amount: parseAmount(targetAmount!) }
        : { basis: "SOURCE_AMOUNT", amount: parseAmount(sourceAmount) },
  };
}
