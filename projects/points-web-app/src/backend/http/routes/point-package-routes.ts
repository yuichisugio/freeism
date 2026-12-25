import { Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import * as v from "valibot";

import {
  type TargetRevision,
  targetRevisionBodySchema,
} from "../../../shared/contracts/managed-target";
import {
  pointPackageBodySchema,
  type PointPackageDetail,
} from "../../../shared/contracts/point-package";
import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import { POINT_PACKAGE_COMPONENT_LIMIT } from "../../domain/point-packages/point-package";
import type { IdempotencyDependencies } from "../../usecases/idempotency/execute-idempotently";
import { createPointPackage } from "../../usecases/point-packages/create-point-package";
import { deletePointPackage } from "../../usecases/point-packages/delete-point-package";
import { getPointPackage } from "../../usecases/point-packages/get-point-package";
import { updatePointPackage } from "../../usecases/point-packages/update-point-package";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import type { NotificationRepository } from "../../usecases/ports/notification-repository";
import type { PointPackageRepository } from "../../usecases/ports/point-package-repository";
import type { TargetAdminRepository } from "../../usecases/ports/target-admin-repository";
import type { UserRepository } from "../../usecases/ports/user-repository";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { optionalReadScope, requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { requireIdempotencyKey } from "../middleware/idempotency-key-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { jsonResponse, problemResponses, requestValidator, VALIDATION_PROBLEMS } from "../openapi";
import { pointPackageNameSchema } from "../../../shared/schemas/managed-target";
import { deleteQuerySchema } from "../request-schemas";
import {
  pointPackageComponentsSchema,
  pointPackageCreateSchema,
  pointPackageSettingEntries,
} from "../schemas/settings-schemas";
import { pageResponse, successResponse } from "../success-response";

/**
 * パッケージの経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface PointPackageRouteDependencies {
  createPointPackageRepository: (env: Env) => PointPackageRepository;
  createTargetAdminRepository: (env: Env) => TargetAdminRepository;
  createUserRepository: (env: Env) => UserRepository;
  createNotificationRepository: (env: Env) => NotificationRepository;
  createIdempotencyDependencies: (env: Env, logContext: AuditContext) => IdempotencyDependencies;
  logWriter: LogWriter;
}

/**
 * パッケージの更新が受け付ける本文。
 * `expectedVersion`のほかに、1つ以上の設定の項目を持つ。
 * 省いた項目は出力に含めないため、送った項目の数で判定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1point-packagespointpackageid
 */
const patchSchema = v.pipe(
  v.object({
    expectedVersion: v.pipe(v.number(), v.safeInteger(), v.minValue(1)),
    name: v.optional(pointPackageNameSchema),
    components: v.optional(pointPackageComponentsSchema),
    ...pointPackageSettingEntries,
  }),
  v.minEntries(2),
);

/**
 * パッケージの詳細の取得が受け付ける本文。
 * `page`・`pageSize`は、直接の構成要素のページに使う。
 */
const querySchema = v.object({
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
  pageSize: v.optional(
    v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(POINT_PACKAGE_COMPONENT_LIMIT)),
    20,
  ),
});

/**
 * パッケージの作成・詳細の取得・更新・完全削除の経路を作る。
 * 作成はログインした利用者が、更新・完全削除はそのパッケージの管理者または`appAdmin`が行う。
 * 詳細の取得は任意の本人認証とし、管理者と`appAdmin`には管理用の範囲を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの管理api
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1point-packagespointpackageid
 * @see ./point-package-routes.worker.test.ts
 */
export function createPointPackageRoutes(dependencies: PointPackageRouteDependencies) {
  const managementOf = (env: Env) => ({
    pointPackages: dependencies.createPointPackageRepository(env),
    admins: dependencies.createTargetAdminRepository(env),
    logWriter: dependencies.logWriter,
  });
  return new Hono<V1Env>()
    .post(
      "/point-packages",
      describeRoute({
        operationId: "createPointPackage",
        summary: "Create a point package",
        responses: {
          201: jsonResponse("The created point package", targetRevisionBodySchema),
          ...problemResponses({
            400: "Malformed request or Idempotency-Key required",
            403: "Insufficient scope, account closed, or request origin rejected",
            404: "A component does not exist or cannot be viewed",
            409: "The package expansion exceeds the limit, or Idempotency-Key reused",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:edit"),
      jsonBody(),
      requestValidator("json", pointPackageCreateSchema, validationHook),
      requireIdempotencyKey,
      async (c) => {
        const draft = c.req.valid("json");
        const actorId = sessionUserOf(c).id;
        const result = await createPointPackage(
          {
            pointPackages: dependencies.createPointPackageRepository(c.env),
            idempotency: dependencies.createIdempotencyDependencies(c.env, auditContextOf(c)),
            logWriter: dependencies.logWriter,
          },
          {
            actorId,
            draft,
            request: {
              scope: {
                owner: { userId: actorId },
                operation: "POINT_PACKAGE_CREATE",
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
      "/point-packages/:pointPackageId",
      describeRoute({
        operationId: "getPointPackage",
        summary: "Get a point package",
        responses: {
          200: {
            description: "The point package and a page of its direct components",
            content: { "application/json": { schema: resolver(pointPackageBodySchema) } },
          },
          ...problemResponses({
            400: "Malformed request",
            404: "The point package does not exist, or is private and the viewer cannot manage it",
            409: "The package expansion exceeds the count or safe integer limit",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      optionalReadScope,
      jsonBody(),
      requestValidator("json", querySchema, validationHook),
      async (c) => {
        const { page, pageSize } = c.req.valid("json");
        const { view, pageInfo } = await getPointPackage(
          {
            ...managementOf(c.env),
            users: dependencies.createUserRepository(c.env),
          },
          {
            id: c.req.param("pointPackageId"),
            viewerId: c.var.sessionUser?.id ?? null,
            page,
            pageSize,
          },
        );
        return pageResponse<PointPackageDetail>(c, view, pageInfo);
      },
    )
    .patch(
      "/point-packages/:pointPackageId",
      describeRoute({
        operationId: "updatePointPackage",
        summary: "Update a point package",
        responses: {
          200: jsonResponse("The updated point package", targetRevisionBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The point package or a component does not exist",
            409: "Version conflict or the package expansion exceeds the limit",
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
          await updatePointPackage(managementOf(c.env), {
            id: c.req.param("pointPackageId"),
            actorId: sessionUserOf(c).id,
            expectedVersion,
            patch,
            audit: auditContextOf(c),
          }),
        );
      },
    )
    .delete(
      "/point-packages/:pointPackageId",
      describeRoute({
        operationId: "deletePointPackage",
        summary: "Delete a point package",
        responses: {
          204: { description: "Deleted the point package" },
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The point package does not exist",
            409: "Version conflict or the point package is in use",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      requestValidator("query", deleteQuerySchema, validationHook),
      async (c) => {
        await deletePointPackage(managementOf(c.env), {
          id: c.req.param("pointPackageId"),
          actorId: sessionUserOf(c).id,
          expectedVersion: c.req.valid("query").expectedVersion,
          audit: auditContextOf(c),
        });
        return c.body(null, 204);
      },
    );
}
