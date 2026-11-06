import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import * as v from "valibot";

import {
  EXCHANGE_RATE_DIRECTIONS,
  type ExchangeRate,
  exchangeRatesBodySchema,
  type ExchangeRatesUpdate,
  exchangeRatesUpdateBodySchema,
} from "../../../shared/contracts/exchange-rates";
import {
  EXCHANGE_RATE_STATUSES,
  type ExchangeRatePair,
} from "../../domain/exchange-rates/exchange-rate";
import { listExchangeRates } from "../../usecases/exchange-rates/list-exchange-rates";
import { updateExchangeRates } from "../../usecases/exchange-rates/update-exchange-rates";
import type { ExchangeRateRepository } from "../../usecases/ports/exchange-rate-repository";
import type { LogWriter } from "../../usecases/ports/log-writer";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { optionalReadScope, requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { jsonResponse, problemResponses, requestValidator, VALIDATION_PROBLEMS } from "../openapi";
import { positiveAmountSchema } from "../request-schemas";
import { pageResponse, successResponse } from "../success-response";

/**
 * 交換倍率の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface ExchangeRateRouteDependencies {
  createExchangeRateRepository: (env: Env) => ExchangeRateRepository;
  logWriter: LogWriter;
}

/**
 * 交換倍率の一覧の取得が受け付ける本文。
 * 指定した軸が交換元か交換先かで絞り込める。
 */
const listSchema = v.object({
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
  direction: v.optional(v.picklist(EXCHANGE_RATE_DIRECTIONS)),
});

/**
 * 評価軸のID。
 */
const criterionIdSchema = v.pipe(v.string(), v.nonEmpty());

/**
 * 競合の検査に使う、既存の設定の`version`。
 */
const versionSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(1));

/**
 * 変更する1つの方向。
 * `SAVE`は倍率・状態を必須とし、`DELETE`はそれらを受け付けない。
 * 交換元と交換先が同じ軸の誤りは、交換先の項目の誤りとする。
 */
const itemSchema = v.pipe(
  v.variant("operation", [
    v.object({
      operation: v.literal("SAVE"),
      sourceEvaluationCriterionId: criterionIdSchema,
      targetEvaluationCriterionId: criterionIdSchema,
      // 交換倍率は、金額の文字列と同じ書式と桁数の正の値とする。
      multiplier: positiveAmountSchema,
      status: v.picklist(EXCHANGE_RATE_STATUSES),
      expectedVersion: v.nullable(versionSchema),
    }),
    v.object({
      operation: v.literal("DELETE"),
      sourceEvaluationCriterionId: criterionIdSchema,
      targetEvaluationCriterionId: criterionIdSchema,
      multiplier: v.optional(v.never()),
      status: v.optional(v.never()),
      expectedVersion: versionSchema,
    }),
  ]),
  v.forward(
    v.check((item) => item.sourceEvaluationCriterionId !== item.targetEvaluationCriterionId),
    ["targetEvaluationCriterionId"],
  ),
);

/**
 * 交換倍率のまとめての更新が受け付ける本文。
 * 1〜100件の方向を持ち、同じ方向を重ねて指定できない。
 * 重ねて指定した2件目以降の要素を、入力エラーの項目とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1exchange-rates
 */
const patchSchema = v.object({
  items: v.pipe(
    v.array(itemSchema),
    v.minLength(1),
    v.maxLength(100),
    v.checkItems(
      (item, index, items) => items.findIndex((other) => isSamePair(other, item)) === index,
    ),
  ),
});

/**
 * 2つの方向が同じかを判定する。
 */
function isSamePair(a: ExchangeRatePair, b: ExchangeRatePair): boolean {
  return (
    a.sourceEvaluationCriterionId === b.sourceEvaluationCriterionId &&
    a.targetEvaluationCriterionId === b.targetEvaluationCriterionId
  );
}

/**
 * 交換倍率の一覧の取得と、まとめての更新の経路を作る。
 * 一覧の取得は任意の本人認証とし、更新は各要素の権限を持つ本人が行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidexchange-rates
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1exchange-rates
 * @see ./exchange-rate-routes.worker.test.ts
 */
export function createExchangeRateRoutes({
  createExchangeRateRepository,
  logWriter,
}: ExchangeRateRouteDependencies) {
  return new Hono<V1Env>()
    .query(
      "/evaluation-criteria/:evaluationCriterionId/exchange-rates",
      describeRoute({
        operationId: "listExchangeRates",
        summary: "List exchange rates of an evaluation criterion",
        responses: {
          200: {
            description: "A page of the exchange rates whose both criteria the viewer can see",
            content: { "application/json": { schema: resolver(exchangeRatesBodySchema) } },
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
      requestValidator("json", listSchema, validationHook),
      async (c) => {
        const { views, pageInfo } = await listExchangeRates(
          { exchangeRates: createExchangeRateRepository(c.env) },
          {
            id: c.req.param("evaluationCriterionId"),
            viewerId: c.var.sessionUser?.id ?? null,
            ...c.req.valid("json"),
          },
        );
        return pageResponse<ExchangeRate[]>(c, views, pageInfo);
      },
    )
    .patch(
      "/exchange-rates",
      describeRoute({
        operationId: "updateExchangeRates",
        summary: "Update exchange rates",
        responses: {
          200: jsonResponse("The result of each exchange rate", exchangeRatesUpdateBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "An evaluation criterion does not exist",
            409: "Version conflict",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      jsonBody(),
      requestValidator("json", patchSchema, validationHook),
      async (c) => {
        const results = await updateExchangeRates(
          { exchangeRates: createExchangeRateRepository(c.env), logWriter },
          {
            actorId: sessionUserOf(c).id,
            items: c.req.valid("json").items,
            audit: auditContextOf(c),
          },
        );
        return successResponse<ExchangeRatesUpdate>(c, { results });
      },
    );
}
