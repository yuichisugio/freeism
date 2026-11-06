import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  type OAuthClient,
  oauthClientBodySchema,
  oauthClientsBodySchema,
} from "../../../shared/contracts/oauth-clients";
import {
  jwksSchema,
  OAUTH_CLIENT_STATUSES,
  oauthClientDescriptionSchema,
  oauthClientNameSchema,
  oauthClientUriSchema,
  redirectUrisSchema,
} from "../../../shared/schemas/oauth-client";
import { createOAuthClient } from "../../usecases/oauth-clients/create-oauth-client";
import { deleteOAuthClient } from "../../usecases/oauth-clients/delete-oauth-client";
import { listOAuthClients } from "../../usecases/oauth-clients/list-oauth-clients";
import { updateOAuthClient } from "../../usecases/oauth-clients/update-oauth-client";
import type { LogWriter } from "../../usecases/ports/log-writer";
import type { NotificationRepository } from "../../usecases/ports/notification-repository";
import type {
  OAuthClientRegistry,
  OAuthClientRepository,
} from "../../usecases/ports/oauth-client-repository";
import type { TargetAdminRepository } from "../../usecases/ports/target-admin-repository";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { requireCookieSession, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { jsonResponse, problemResponses, requestValidator, VALIDATION_PROBLEMS } from "../openapi";
import { pageResponse, successResponse } from "../success-response";

/**
 * OAuthクライアントの経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 * 標準のクライアント管理のAPIは操作者のセッションで呼ぶため、登録先は要求のヘッダーも受け取る。
 */
export interface OAuthClientRouteDependencies {
  createOAuthClientRepository: (env: Env) => OAuthClientRepository;
  createOAuthClientRegistry: (env: Env, headers: Headers) => OAuthClientRegistry;
  createTargetAdminRepository: (env: Env) => TargetAdminRepository;
  createNotificationRepository: (env: Env) => NotificationRepository;
  logWriter: LogWriter;
}

// --------------------------------------------------

/**
 * 登録が受け付ける本文。
 */
const createSchema = v.object({
  name: oauthClientNameSchema,
  uri: v.optional(oauthClientUriSchema),
  description: v.optional(oauthClientDescriptionSchema),
  redirectUris: redirectUrisSchema,
  jwks: jwksSchema,
});

/**
 * 更新が受け付ける本文。
 * 1つ以上の項目を持ち、公開鍵とほかの項目は受け付けない。
 * 紹介URLの`null`による削除は受け付けない。
 */
const patchSchema = v.pipe(
  v.strictObject({
    name: v.optional(oauthClientNameSchema),
    uri: v.optional(oauthClientUriSchema),
    description: v.optional(oauthClientDescriptionSchema),
    redirectUris: v.optional(redirectUrisSchema),
    status: v.optional(v.picklist(OAUTH_CLIENT_STATUSES)),
  }),
  v.minEntries(1),
);

/**
 * 一覧の取得が受け付ける本文。
 */
const listSchema = v.object({
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
});

// --------------------------------------------------

/**
 * OAuthクライアントの一覧・登録・更新（一時停止・再開を含む）・削除の経路を作る。
 * どの経路もCookieセッションだけで受け付け、`Idempotency-Key`・`version`を使わない。
 * 一覧と登録はログインした利用者が、更新と削除はそのクライアントの管理者または`appAdmin`が行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthクライアント管理のapi
 * @see ./oauth-client-routes.worker.test.ts
 */
export function createOAuthClientRoutes(dependencies: OAuthClientRouteDependencies) {
  const managementOf = (env: Env) => ({
    oauthClients: dependencies.createOAuthClientRepository(env),
    admins: dependencies.createTargetAdminRepository(env),
    logWriter: dependencies.logWriter,
  });
  return new Hono<V1Env>()
    .query(
      "/oauth-clients",
      describeRoute({
        operationId: "listOAuthClients",
        summary: "List my OAuth clients",
        responses: {
          200: jsonResponse("A page of the OAuth clients I manage", oauthClientsBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Account closed or request origin rejected",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireCookieSession,
      jsonBody(),
      requestValidator("json", listSchema, validationHook),
      async (c) => {
        const { items, ...pageInfo } = await listOAuthClients(managementOf(c.env), {
          actorId: sessionUserOf(c).id,
          page: c.req.valid("json").page,
        });
        return pageResponse<OAuthClient[]>(c, items, pageInfo);
      },
    )
    .post(
      "/oauth-clients",
      describeRoute({
        operationId: "createOAuthClient",
        summary: "Register an OAuth client",
        responses: {
          201: jsonResponse("The registered OAuth client", oauthClientBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Account closed or request origin rejected",
            409: "I manage the maximum number of OAuth clients",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireCookieSession,
      jsonBody(),
      requestValidator("json", createSchema, validationHook),
      async (c) => {
        const { uri, description, ...settings } = c.req.valid("json");
        const view = await createOAuthClient(
          {
            ...managementOf(c.env),
            registry: dependencies.createOAuthClientRegistry(c.env, c.req.raw.headers),
          },
          {
            actorId: sessionUserOf(c).id,
            settings: { ...settings, uri: uri ?? null, description: description ?? null },
            audit: auditContextOf(c),
          },
        );
        return successResponse<OAuthClient>(c, view, 201);
      },
    )
    .patch(
      "/oauth-clients/:clientId",
      describeRoute({
        operationId: "updateOAuthClient",
        summary: "Update an OAuth client",
        responses: {
          200: jsonResponse("The updated OAuth client", oauthClientBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Permission denied, account closed, or request origin rejected",
            404: "The OAuth client does not exist",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireCookieSession,
      jsonBody(),
      requestValidator("json", patchSchema, validationHook),
      async (c) => {
        const view = await updateOAuthClient(
          {
            ...managementOf(c.env),
            registry: dependencies.createOAuthClientRegistry(c.env, c.req.raw.headers),
          },
          {
            clientId: c.req.param("clientId"),
            actorId: sessionUserOf(c).id,
            patch: c.req.valid("json"),
            audit: auditContextOf(c),
          },
        );
        return successResponse<OAuthClient>(c, view);
      },
    )
    .delete(
      "/oauth-clients/:clientId",
      describeRoute({
        operationId: "deleteOAuthClient",
        summary: "Delete an OAuth client",
        responses: {
          204: { description: "Deleted the OAuth client" },
          ...problemResponses({
            403: "Permission denied, account closed, or request origin rejected",
            404: "The OAuth client does not exist",
          }),
        },
      }),
      requireCookieSession,
      async (c) => {
        await deleteOAuthClient(managementOf(c.env), {
          clientId: c.req.param("clientId"),
          actorId: sessionUserOf(c).id,
          audit: auditContextOf(c),
        });
        return c.body(null, 204);
      },
    );
}
