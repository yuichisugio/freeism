import { sValidator } from "@hono/standard-validator";
import type { Context } from "hono";
import { Hono } from "hono";
import { deleteCookie } from "hono/cookie";
import * as v from "valibot";

import { findAccountSessionCookies } from "../../infrastructure/auth/session-cookies";
import { closeAccount } from "../../usecases/account-closure/close-account";
import { previewAccountClosure } from "../../usecases/account-closure/preview-account-closure";
import { reopenAccount } from "../../usecases/account-closure/reopen-account";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import type { UserRepository } from "../../usecases/ports/user-repository";
import type { V1Env } from "../api-env";
import { sessionUserOf } from "../auth/authentication-middleware";
import { jsonBody, validationHook } from "../middleware/json-body-middleware";
import { successResponse } from "../success-response";

/**
 * 退会と再開の経路が使う実装。
 * D1のbindingは要求ごとの`env`から得るため、保存先は作成関数で受け取る。
 */
export interface AccountClosureRouteDependencies {
  createUserRepository: (env: Env) => UserRepository;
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
  logWriter,
}: AccountClosureRouteDependencies) {
  const emptyBody = [jsonBody(), sValidator("json", emptyBodySchema, validationHook)] as const;
  return (
    new Hono<V1Env>()
      // operationId: previewAccountClosure
      .query("/me/closure/preview", ...emptyBody, async (c) =>
        successResponse(
          c,
          await previewAccountClosure(createUserRepository(c.env), sessionUserOf(c).id),
        ),
      )
      // operationId: closeAccount
      .post("/me/closure", ...emptyBody, async (c) => {
        const { id, sessionToken } = sessionUserOf(c);
        const data = await closeAccount(
          { users: createUserRepository(c.env), logWriter },
          { userId: id, audit: auditContextOf(c) },
        );
        for (const { name, attributes } of await findAccountSessionCookies(c.env, sessionToken)) {
          deleteCookie(c, name, attributes);
        }
        return successResponse(c, data);
      })
      // operationId: previewAccountReopening
      // 評価軸ごとの残高・累計評価額を持つ表がまだないため、空の一覧を返す。
      .query("/me/reopening/preview", ...emptyBody, (c) => successResponse(c, { points: [] }))
      // operationId: reopenAccount
      .post("/me/reopening", ...emptyBody, async (c) =>
        successResponse(
          c,
          await reopenAccount(
            { users: createUserRepository(c.env), logWriter },
            { userId: sessionUserOf(c).id, audit: auditContextOf(c) },
          ),
        ),
      )
  );
}

// --------------------------------------------------

/**
 * 監査を記録する要求の、実行環境と通信IDを返す。
 */
function auditContextOf(c: Context<V1Env>): AuditContext {
  return { environment: c.env.APP_ENV, requestId: c.var.requestId };
}
