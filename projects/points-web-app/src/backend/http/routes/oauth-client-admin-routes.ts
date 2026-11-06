import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  type OAuthClientAdmin,
  oauthClientAdminBodySchema,
} from "../../../shared/contracts/oauth-clients";
import { addOAuthClientAdmin } from "../../usecases/oauth-clients/add-oauth-client-admin";
import { removeOAuthClientAdmin } from "../../usecases/oauth-clients/remove-oauth-client-admin";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { requireCookieSession, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { jsonResponse, problemResponses, requestValidator, VALIDATION_PROBLEMS } from "../openapi";
import { successResponse } from "../success-response";
import type { OAuthClientRouteDependencies } from "./oauth-client-routes";

/**
 * 管理者の追加が受け付ける本文。
 */
const addAdminSchema = v.object({ userId: v.pipe(v.string(), v.nonEmpty()) });

/**
 * OAuthクライアントの管理者の追加・解除・退出の経路を作る。
 * どの経路もCookieセッションだけで受け付け、そのクライアントの管理者または`appAdmin`が行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1oauth-clientsclientidadmins
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1oauth-clientsclientidadminsuserid
 * @see ./oauth-client-admin-routes.worker.test.ts
 */
export function createOAuthClientAdminRoutes({
  createOAuthClientRepository,
  createTargetAdminRepository,
  createNotificationRepository,
  logWriter,
}: Omit<OAuthClientRouteDependencies, "createOAuthClientRegistry">) {
  const dependenciesOf = (env: Env) => ({
    oauthClients: createOAuthClientRepository(env),
    admins: createTargetAdminRepository(env),
    notifications: createNotificationRepository(env),
    logWriter,
  });
  return new Hono<V1Env>()
    .post(
      "/oauth-clients/:clientId/admins",
      describeRoute({
        operationId: "addOAuthClientAdmin",
        summary: "Add an OAuth client admin",
        responses: {
          200: jsonResponse("The user is already an admin", oauthClientAdminBodySchema),
          201: jsonResponse("The added admin", oauthClientAdminBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Permission denied, account closed, or request origin rejected",
            404: "The OAuth client or the user does not exist",
            409: "The OAuth client cannot have more admins, or the user cannot be an admin",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireCookieSession,
      jsonBody(),
      requestValidator("json", addAdminSchema, validationHook),
      async (c) => {
        const { admin, created } = await addOAuthClientAdmin(dependenciesOf(c.env), {
          clientId: c.req.param("clientId"),
          actorId: sessionUserOf(c).id,
          userId: c.req.valid("json").userId,
          audit: auditContextOf(c),
        });
        return successResponse<OAuthClientAdmin>(c, admin, created ? 201 : 200);
      },
    )
    .delete(
      "/oauth-clients/:clientId/admins/:userId",
      describeRoute({
        operationId: "removeOAuthClientAdmin",
        summary: "Remove an OAuth client admin",
        responses: {
          204: { description: "Removed the admin" },
          ...problemResponses({
            403: "Permission denied, account closed, or request origin rejected",
            404: "The OAuth client or the admin does not exist",
          }),
        },
      }),
      requireCookieSession,
      async (c) => {
        await removeOAuthClientAdmin(dependenciesOf(c.env), {
          clientId: c.req.param("clientId"),
          actorId: sessionUserOf(c).id,
          userId: c.req.param("userId"),
          audit: auditContextOf(c),
        });
        return c.body(null, 204);
      },
    );
}
