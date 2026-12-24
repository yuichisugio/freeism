import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";

import {
  type AccountsConnection,
  accountsConnectionSchema,
} from "../../../shared/contracts/accounts-connections.ts";
import { emptyRequestSchema } from "../../../shared/contracts/requests.ts";
import { dataResponseSchema } from "../../../shared/contracts/responses.ts";
import { listAccountsConnections } from "../../usecases/list-accounts-connections.ts";
import { refreshAccountsConnection } from "../../usecases/refresh-accounts-connection.ts";
import type { AppEnv } from "../app-env.ts";
import { requireCookieSession } from "../auth/viewer-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { successResponse } from "../responses.ts";

/**
 * 本人のAccounts連携のAPI。
 * 連携の開始と解除は、Better Auth標準の`/link-social`と`/unlink-account`で行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts連携の画面とapi
 */
export const accountsConnectionRoutes = new Hono<AppEnv>()
  .query(
    "/me/accounts-connections",
    describeRoute({
      operationId: "listAccountsConnections",
      summary: "List the user's Accounts connections",
      responses: {
        ...documentSuccess(
          200,
          "All Accounts connections of the user, with the external accounts saved at the last refresh.",
          dataResponseSchema(v.array(accountsConnectionSchema)),
        ),
        ...documentProblems("VALIDATION_FAILED"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    async (c) =>
      successResponse<AccountsConnection[]>(
        c,
        await listAccountsConnections(c.var.dependencies, c.var.viewer),
      ),
  )
  .post(
    "/me/accounts-connections/:accountsConnectionId/refreshes",
    describeRoute({
      operationId: "refreshAccountsConnection",
      summary: "Refresh the external accounts of an Accounts connection",
      responses: {
        ...documentSuccess(
          200,
          "The connection with the external accounts that the Accounts user currently provides.",
          dataResponseSchema(accountsConnectionSchema),
        ),
        ...documentProblems("RESOURCE_NOT_FOUND", "VALIDATION_FAILED", "DEPENDENCY_UNAVAILABLE"),
      },
    }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    async (c) =>
      successResponse<AccountsConnection>(
        c,
        await refreshAccountsConnection(c.var.dependencies, {
          userId: c.var.viewer.userId,
          accountsConnectionId: c.req.param("accountsConnectionId"),
        }),
      ),
  );
