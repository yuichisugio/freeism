import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import { type Admin, adminBodySchema } from "../../../shared/contracts/person";
import { addPointPackageAdmin } from "../../usecases/point-packages/add-point-package-admin";
import { removePointPackageAdmin } from "../../usecases/point-packages/remove-point-package-admin";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { jsonResponse, problemResponses, requestValidator, VALIDATION_PROBLEMS } from "../openapi";
import { successResponse } from "../success-response";
import type { PointPackageRouteDependencies } from "./point-package-routes";

/**
 * 管理者の追加が受け付ける本文。
 */
const addAdminSchema = v.object({ userId: v.pipe(v.string(), v.nonEmpty()) });

/**
 * パッケージの管理者の追加・解除・退出の経路を作る。
 * どの経路も、そのパッケージの管理者または`appAdmin`が行い、`Idempotency-Key`・`version`を使わない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1point-packagespointpackageidadmins
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1point-packagespointpackageidadminsuserid
 * @see ./point-package-admin-routes.worker.test.ts
 */
export function createPointPackageAdminRoutes({
  createPointPackageRepository,
  createTargetAdminRepository,
  createNotificationRepository,
  logWriter,
}: Pick<
  PointPackageRouteDependencies,
  | "createPointPackageRepository"
  | "createTargetAdminRepository"
  | "createNotificationRepository"
  | "logWriter"
>) {
  const dependenciesOf = (env: Env) => ({
    pointPackages: createPointPackageRepository(env),
    admins: createTargetAdminRepository(env),
    notifications: createNotificationRepository(env),
    logWriter,
  });
  return new Hono<V1Env>()
    .post(
      "/point-packages/:pointPackageId/admins",
      describeRoute({
        operationId: "addPointPackageAdmin",
        summary: "Add a point package admin",
        responses: {
          200: jsonResponse("The user is already an admin", adminBodySchema),
          201: jsonResponse("The added admin", adminBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The point package or the user does not exist",
            409: "The point package cannot have more admins, or the user cannot be an admin",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      jsonBody(),
      requestValidator("json", addAdminSchema, validationHook),
      async (c) => {
        const { admin, created } = await addPointPackageAdmin(dependenciesOf(c.env), {
          id: c.req.param("pointPackageId"),
          actorId: sessionUserOf(c).id,
          userId: c.req.valid("json").userId,
          audit: auditContextOf(c),
        });
        return successResponse<Admin>(c, admin, created ? 201 : 200);
      },
    )
    .delete(
      "/point-packages/:pointPackageId/admins/:userId",
      describeRoute({
        operationId: "removePointPackageAdmin",
        summary: "Remove a point package admin",
        responses: {
          204: { description: "Removed the admin" },
          ...problemResponses({
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The point package or the admin does not exist",
          }),
        },
      }),
      requireScope("points:admin"),
      async (c) => {
        await removePointPackageAdmin(dependenciesOf(c.env), {
          id: c.req.param("pointPackageId"),
          actorId: sessionUserOf(c).id,
          userId: c.req.param("userId"),
          audit: auditContextOf(c),
        });
        return c.body(null, 204);
      },
    );
}
