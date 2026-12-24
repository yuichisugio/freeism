import { Hono } from "hono";
import { describeRoute } from "hono-openapi";

import { emptyRequestSchema } from "../../../shared/contracts/requests.ts";
import { dataResponseSchema } from "../../../shared/contracts/responses.ts";
import { type AccountStatus, accountStatusSchema } from "../../../shared/contracts/users.ts";
import { closeAccount } from "../../usecases/close-account.ts";
import { reopenAccount } from "../../usecases/reopen-account.ts";
import type { AppEnv } from "../app-env.ts";
import {
  requireCookieSession,
  requireCookieSessionIncludingClosed,
} from "../auth/viewer-middleware.ts";
import { auditAccountStatusChange } from "../middleware/audit-middleware.ts";
import { jsonBody } from "../middleware/request-body-middleware.ts";
import { requestValidator } from "../middleware/request-validator.ts";
import { documentProblems, documentSuccess } from "../openapi.ts";
import { successResponse } from "../responses.ts";

/**
 * 本人の退会と再開のAPI。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開
 */
export const accountRoutes = new Hono<AppEnv>()
  .post(
    "/me/closure",
    describeRoute({
      operationId: "closeAccount",
      summary: "Close the user's own account",
      responses: {
        ...documentSuccess(200, "The closed account.", dataResponseSchema(accountStatusSchema)),
        ...documentProblems("ACCOUNT_CLOSE_BLOCKED", "VALIDATION_FAILED"),
      },
    }),
    auditAccountStatusChange({ operation: "closeAccount", nextStatus: "CLOSED" }),
    requireCookieSession,
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    async (c) =>
      successResponse<AccountStatus>(
        c,
        await closeAccount(c.var.dependencies, c.var.viewer.userId),
      ),
  )
  .post(
    "/me/reopening",
    describeRoute({
      operationId: "reopenAccount",
      summary: "Reopen the user's own closed account",
      responses: {
        ...documentSuccess(200, "The active account.", dataResponseSchema(accountStatusSchema)),
        ...documentProblems("VALIDATION_FAILED"),
      },
    }),
    auditAccountStatusChange({ operation: "reopenAccount", nextStatus: "ACTIVE" }),
    requireCookieSessionIncludingClosed,
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    async (c) =>
      successResponse<AccountStatus>(
        c,
        await reopenAccount(c.var.dependencies, c.var.viewer.userId),
      ),
  );
