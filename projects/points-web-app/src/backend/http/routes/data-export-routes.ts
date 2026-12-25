import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import { dataExportDocumentSchema } from "../../../shared/contracts/data-export";
import { getDataExport } from "../../usecases/data-export/export-my-data";
import type { D1CallBudget } from "../../usecases/ports/d1-call-budget";
import type { DataExportRepository } from "../../usecases/ports/data-export-repository";
import type { PointHistoryRepository } from "../../usecases/ports/point-history-repository";
import type { V1Env } from "../api-env";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { jsonResponse, problemResponses, requestValidator } from "../openapi";

/**
 * JSONエクスポートの経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先とD1の呼び出しの予算は作成関数で受け取る。
 */
export interface DataExportRouteDependencies {
  createDataExportRepository: (env: Env) => DataExportRepository;
  createPointHistoryRepository: (env: Env) => PointHistoryRepository;
  createD1CallBudget: (env: Env) => D1CallBudget;
}

/**
 * JSONエクスポートの経路のパス。
 * 整形済みのJSONを返すため、共通の`prettyJSON()`から外す。
 */
export const DATA_EXPORT_PATH = "/api/v1/me/data-export";

/**
 * JSONエクスポートが受け付ける本文`{}`。
 */
const emptyBodySchema = v.object({});

/**
 * 本人のデータのJSONエクスポートの経路を作る。
 * 本人認証とし、退会済みの本人は共通の処理が拒否する。
 * 本文は`data`・`meta`で包まず、整形済みのJSONのバイト列をそのまま返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1medata-export
 * @see ./data-export-routes.worker.test.ts
 */
export function createDataExportRoutes({
  createDataExportRepository,
  createPointHistoryRepository,
  createD1CallBudget,
}: DataExportRouteDependencies) {
  return new Hono<V1Env>().query(
    "/me/data-export",
    describeRoute({
      operationId: "getDataExport",
      summary: "Export my data",
      responses: {
        200: jsonResponse(
          "The export document as pretty-printed JSON, not wrapped in data and meta",
          dataExportDocumentSchema,
        ),
        ...problemResponses({
          400: "Malformed request",
          403: "Insufficient scope, account closed, or request origin rejected",
          422: "Validation failed, or the export exceeds the size limit",
        }),
      },
    }),
    requireScope("points:read"),
    jsonBody(),
    requestValidator("json", emptyBodySchema, validationHook),
    async (c) => {
      const bytes = await getDataExport(
        {
          dataExports: createDataExportRepository(c.env),
          pointHistory: createPointHistoryRepository(c.env),
          budget: createD1CallBudget(c.env),
        },
        { userId: sessionUserOf(c).id, now: Date.now() },
      );
      return c.body(bytes, 200, { "Content-Type": "application/json" });
    },
  );
}
