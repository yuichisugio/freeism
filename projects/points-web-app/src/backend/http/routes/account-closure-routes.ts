import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import { deleteCookie } from "hono/cookie";
import * as v from "valibot";

import type {
  AccountClosurePreview,
  ClosedAccount,
} from "../../../shared/contracts/account-closure";
import type {
  AccountReopeningPreview,
  ReopenedAccount,
} from "../../../shared/contracts/account-reopening";
import { findAccountSessionCookies } from "../../infrastructure/auth/session-cookies";
import { closeAccount } from "../../usecases/account-closure/close-account";
import { previewAccountClosure } from "../../usecases/account-closure/preview-account-closure";
import { previewAccountReopening } from "../../usecases/account-closure/preview-account-reopening";
import { reopenAccount } from "../../usecases/account-closure/reopen-account";
import type { LogWriter } from "../../usecases/ports/log-writer";
import type { PointAccountRepository } from "../../usecases/ports/point-account-repository";
import type { UserRepository } from "../../usecases/ports/user-repository";
import type { V1Env } from "../api-env";
import { auditContextOf } from "../audit-context";
import {
  cookieSessionUserOf,
  requireCookieSession,
  sessionUserOf,
} from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { requestValidator } from "../openapi";
import { successResponse } from "../success-response";

/**
 * 退会と再開の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface AccountClosureRouteDependencies {
  createUserRepository: (env: Env) => UserRepository;
  createPointAccountRepository: (env: Env) => PointAccountRepository;
  logWriter: LogWriter;
}

/**
 * 退会と再開のAPIが受け付ける本文`{}`。
 */
const emptyBodySchema = v.object({});

/**
 * 退会と再開のAPIの経路を作る。
 * どの経路もCookieセッションだけで受け付け、退会済みの本人は再開の確認と確定だけを呼べる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 * @see ./account-closure-routes.worker.test.ts
 */
export function createAccountClosureRoutes({
  createUserRepository,
  createPointAccountRepository,
  logWriter,
}: AccountClosureRouteDependencies) {
  const emptyBody = [
    jsonBody(),
    requestValidator("json", emptyBodySchema, validationHook),
  ] as const;
  return new Hono<V1Env>()
    .query(
      "/me/closure/preview",
      describeRoute({
        operationId: "previewAccountClosure",
        summary: "Preview closing my account",
      }),
      requireCookieSession,
      ...emptyBody,
      async (c) =>
        successResponse<AccountClosurePreview>(
          c,
          await previewAccountClosure(createUserRepository(c.env), sessionUserOf(c).id),
        ),
    )
    .post(
      "/me/closure",
      describeRoute({ operationId: "closeAccount", summary: "Close my account" }),
      requireCookieSession,
      ...emptyBody,
      async (c) => {
        const { id, sessionToken } = cookieSessionUserOf(c);
        const data = await closeAccount(
          { users: createUserRepository(c.env), logWriter },
          { userId: id, audit: auditContextOf(c) },
        );
        for (const { name, attributes } of await findAccountSessionCookies(c.env, sessionToken)) {
          deleteCookie(c, name, attributes);
        }
        return successResponse<ClosedAccount>(c, data);
      },
    )
    .query(
      "/me/reopening/preview",
      describeRoute({
        operationId: "previewAccountReopening",
        summary: "Preview reopening my account",
      }),
      requireCookieSession,
      ...emptyBody,
      async (c) =>
        successResponse<AccountReopeningPreview>(
          c,
          await previewAccountReopening(createPointAccountRepository(c.env), sessionUserOf(c).id),
        ),
    )
    .post(
      "/me/reopening",
      describeRoute({ operationId: "reopenAccount", summary: "Reopen my account" }),
      requireCookieSession,
      ...emptyBody,
      async (c) =>
        successResponse<ReopenedAccount>(
          c,
          await reopenAccount(
            { users: createUserRepository(c.env), logWriter },
            { userId: sessionUserOf(c).id, audit: auditContextOf(c) },
          ),
        ),
    );
}
