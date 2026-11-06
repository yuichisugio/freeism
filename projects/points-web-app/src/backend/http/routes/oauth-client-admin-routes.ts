import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import type { OAuthClientAdmin } from "../../../shared/contracts/oauth-clients";
import { addOAuthClientAdmin } from "../../usecases/oauth-clients/add-oauth-client-admin";
import { removeOAuthClientAdmin } from "../../usecases/oauth-clients/remove-oauth-client-admin";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { requireCookieSession, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { requestValidator } from "../openapi";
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
      describeRoute({ operationId: "addOAuthClientAdmin", summary: "Add an OAuth client admin" }),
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
