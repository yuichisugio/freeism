import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";

import {
  type AutoDistributionSetting,
  autoDistributionSettingBodySchema,
} from "../../../shared/contracts/auto-distribution";
import { replaceAutoDistributionSetting } from "../../usecases/auto-distribution/replace-auto-distribution-setting";
import type { AutoDistributionSettingRepository } from "../../usecases/ports/auto-distribution-setting-repository";
import type { LogWriter } from "../../usecases/ports/log-writer";
import type { PointPackageRepository } from "../../usecases/ports/point-package-repository";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { problemResponses, requestValidator } from "../openapi";
import { autoDistributionSettingSchema } from "../schemas/settings-schemas";
import { successResponse } from "../success-response";

/**
 * 自動分配の設定の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface AutoDistributionSettingRouteDependencies {
  createAutoDistributionSettingRepository: (env: Env) => AutoDistributionSettingRepository;
  createPointPackageRepository: (env: Env) => PointPackageRepository;
  logWriter: LogWriter;
}

/**
 * 本人の公式パッケージ・自動分配の設定の経路を作る。
 * 本人認証とし、退会済みの本人は共通の処理が拒否する。
 * 現在の設定は、利用者のプロフィールの取得で返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージ自動分配の設定のapi
 * @see ./auto-distribution-setting-routes.worker.test.ts
 */
export function createAutoDistributionSettingRoutes(
  dependencies: AutoDistributionSettingRouteDependencies,
) {
  return new Hono<V1Env>().put(
    "/me/auto-distribution-setting",
    describeRoute({
      operationId: "replaceAutoDistributionSetting",
      summary: "Replace my auto-distribution setting",
      responses: {
        200: {
          description: "The saved auto-distribution setting",
          content: { "application/json": { schema: resolver(autoDistributionSettingBodySchema) } },
        },
        ...problemResponses({
          400: "Malformed request",
          401: "Authentication required or invalid access token",
          403: "Insufficient scope, account closed, or request origin rejected",
          413: "Request body too large",
          415: "Content type unsupported",
          422: "Validation failed",
          429: "Rate limited",
        }),
      },
    }),
    requireScope("points:edit"),
    jsonBody(),
    requestValidator("json", autoDistributionSettingSchema, validationHook),
    async (c) => {
      const { enabled, distributionBasis, distributionValue, targets } = c.req.valid("json");
      const data = await replaceAutoDistributionSetting(
        {
          autoDistributionSettings: dependencies.createAutoDistributionSettingRepository(c.env),
          pointPackages: dependencies.createPointPackageRepository(c.env),
          logWriter: dependencies.logWriter,
        },
        {
          userId: sessionUserOf(c).id,
          settings: {
            enabled,
            distributionBasis: distributionBasis ?? null,
            distributionValue: distributionValue ?? null,
            targets,
          },
          audit: auditContextOf(c),
        },
      );
      return successResponse<AutoDistributionSetting>(c, data);
    },
  );
}
