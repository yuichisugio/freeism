import { type Context, Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  type AccountsConnection,
  accountsConnectionsBodySchema,
  type AdminAccountsConnection,
  adminAccountsConnectionBodySchema,
} from "../../../shared/contracts/accounts-connections";
import {
  accountsClientIdSchema,
  accountsConnectionDisplayNameSchema,
} from "../../../shared/schemas/accounts-connection";
import { ACCOUNTS_CONNECTION_STATUSES } from "../../domain/accounts-connections/accounts-connection";
import { createAccountsConnection } from "../../usecases/accounts-connections/create-accounts-connection";
import { listAccountsConnections } from "../../usecases/accounts-connections/list-accounts-connections";
import { updateAccountsConnection } from "../../usecases/accounts-connections/update-accounts-connection";
import type { AccountsConnectionRepository } from "../../usecases/ports/accounts-connection-repository";
import type { AccountsGateway } from "../../usecases/ports/accounts-gateway";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import type { UserRepository } from "../../usecases/ports/user-repository";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import { requireScope, sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import {
  ACCOUNTS_DEPENDENCY_PROBLEMS,
  jsonResponse,
  problemResponses,
  requestValidator,
  VALIDATION_PROBLEMS,
} from "../openapi";
import { pageResponse, successResponse } from "../success-response";

/**
 * 接続先Accountsの経路が使う実装。
 * D1のbindingとsecretは要求ごとの`env`から得るため、保存先とAccountsとのやり取りは作成関数で受け取る。
 * Accountsとのやり取りは、失敗の構造化ログに要求の実行環境と通信IDを書くため、それも受け取る。
 */
export interface AccountsConnectionRouteDependencies {
  createAccountsConnectionRepository: (env: Env) => AccountsConnectionRepository;
  createUserRepository: (env: Env) => UserRepository;
  createAccountsGateway: (env: Env, logContext: AuditContext) => AccountsGateway;
  logWriter: LogWriter;
}

/**
 * 接続先のorigin。
 * 形式の検査は、ローカルでloopbackのHTTPを受け付けるかによるため、ユースケースで行う。
 */
const originSchema = v.string("ACCOUNTS_CONNECTION_ORIGIN_INVALID");

/**
 * 競合の検査に使う、現在の`version`。
 */
const versionSchema = v.pipe(v.number(), v.safeInteger(), v.minValue(1));

/**
 * 接続先の一覧の取得が受け付ける本文。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1accounts-connections
 */
const listSchema = v.object({
  status: v.optional(v.pipe(v.array(v.picklist(ACCOUNTS_CONNECTION_STATUSES)), v.minLength(1))),
  page: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1)), 1),
  pageSize: v.optional(v.pipe(v.number(), v.safeInteger(), v.minValue(1), v.maxValue(100)), 20),
});

/**
 * 接続先の作成が受け付ける本文。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1adminaccounts-connections
 */
const createSchema = v.object({
  origin: originSchema,
  displayName: accountsConnectionDisplayNameSchema,
});

/**
 * 接続先の有効化・取り下げが受け付ける本文。
 * 有効化はClient IDを必須とし、取り下げはClient IDを受け付けない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1adminaccounts-connectionsaccountsconnectionid
 */
const patchSchema = v.variant("status", [
  v.object({
    status: v.literal("ACTIVE"),
    expectedVersion: versionSchema,
    clientId: accountsClientIdSchema,
  }),
  v.object({
    status: v.literal("WITHDRAWN"),
    expectedVersion: versionSchema,
    clientId: v.optional(v.never()),
  }),
]);

/**
 * 接続先の一覧の取得と、`appAdmin`による作成・有効化・取り下げの経路を作る。
 * どの経路も本人認証を求め、`Idempotency-Key`を使わない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts連携のapi
 * @see ./accounts-connection-routes.worker.test.ts
 */
export function createAccountsConnectionRoutes(dependencies: AccountsConnectionRouteDependencies) {
  const managementOf = (c: Context<V1Env>) => ({
    connections: dependencies.createAccountsConnectionRepository(c.env),
    users: dependencies.createUserRepository(c.env),
    gateway: dependencies.createAccountsGateway(c.env, auditContextOf(c)),
    logWriter: dependencies.logWriter,
  });
  return new Hono<V1Env>()
    .query(
      "/accounts-connections",
      describeRoute({
        operationId: "listAccountsConnections",
        summary: "List Accounts connections",
        responses: {
          200: jsonResponse("A page of Accounts connections", accountsConnectionsBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, account closed, or request origin rejected",
            ...VALIDATION_PROBLEMS,
          }),
        },
      }),
      requireScope("points:read"),
      jsonBody(),
      requestValidator("json", listSchema, validationHook),
      async (c) => {
        const { status, page, pageSize } = c.req.valid("json");
        const { views, pageInfo } = await listAccountsConnections(
          {
            connections: dependencies.createAccountsConnectionRepository(c.env),
            users: dependencies.createUserRepository(c.env),
          },
          {
            viewerId: sessionUserOf(c).id,
            statuses: status,
            page,
            pageSize,
            appOrigin: c.env.APP_ORIGIN,
          },
        );
        return pageResponse<(AccountsConnection | AdminAccountsConnection)[]>(c, views, pageInfo);
      },
    )
    .post(
      "/admin/accounts-connections",
      describeRoute({
        operationId: "createAccountsConnection",
        summary: "Create an Accounts connection",
        responses: {
          201: jsonResponse("The created Accounts connection", adminAccountsConnectionBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            409: "The origin is already registered",
            422: "Validation failed or the Accounts discovery is invalid",
            ...ACCOUNTS_DEPENDENCY_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      jsonBody(),
      requestValidator("json", createSchema, validationHook),
      async (c) => {
        const { origin, displayName } = c.req.valid("json");
        const view = await createAccountsConnection(managementOf(c), {
          actorId: sessionUserOf(c).id,
          origin,
          displayName,
          allowLoopbackHttp: c.env.APP_ENV === "local",
          appOrigin: c.env.APP_ORIGIN,
          audit: auditContextOf(c),
        });
        return successResponse<AdminAccountsConnection>(c, view, 201);
      },
    )
    .patch(
      "/admin/accounts-connections/:accountsConnectionId",
      describeRoute({
        operationId: "updateAccountsConnection",
        summary: "Activate or withdraw an Accounts connection",
        responses: {
          200: jsonResponse("The updated Accounts connection", adminAccountsConnectionBodySchema),
          ...problemResponses({
            400: "Malformed request",
            403: "Insufficient scope, permission denied, account closed, or request origin rejected",
            404: "The Accounts connection is not found",
            409: "Version conflict, or the Accounts connection is not pending or already withdrawn",
            422: "Validation failed or the client verification failed",
            ...ACCOUNTS_DEPENDENCY_PROBLEMS,
          }),
        },
      }),
      requireScope("points:admin"),
      jsonBody(),
      requestValidator("json", patchSchema, validationHook),
      async (c) => {
        const body = c.req.valid("json");
        const view = await updateAccountsConnection(managementOf(c), {
          id: c.req.param("accountsConnectionId"),
          actorId: sessionUserOf(c).id,
          change:
            body.status === "ACTIVE"
              ? body
              : { status: body.status, expectedVersion: body.expectedVersion },
          appOrigin: c.env.APP_ORIGIN,
          audit: auditContextOf(c),
        });
        return successResponse<AdminAccountsConnection>(c, view);
      },
    );
}
