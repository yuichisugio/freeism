import type { MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";

import { APP_ADMIN_ROLE } from "../../../shared/contracts/auth.ts";
import type { AppEnv } from "../app-env.ts";
import { documentProblems, withDocumentation } from "../openapi.ts";
import { ApiError } from "../problem-details.ts";

/** Cookieセッションで確認した本人。 */
export interface Viewer {
  userId: string;
  isAppAdmin: boolean;
  profileStatus: "ACTIVE" | "CLOSED";
}

type ViewerEnv = AppEnv & { Variables: { viewer: Viewer } };

/**
 * Cookieのセッションから本人を確認し、`c.var.viewer`へ入れる。
 * セッションを延長したときの新しいCookieも、応答へ引き継ぐ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#httpとapi
 */
export const resolveViewer = createMiddleware<AppEnv>(async (c, next) => {
  const { headers, response } = await c.var.dependencies.auth.api.getSession({
    headers: c.req.raw.headers,
    returnHeaders: true,
  });
  c.set(
    "viewer",
    response && {
      userId: response.user.id,
      isAppAdmin: response.user.role?.split(",").includes(APP_ADMIN_ROLE) ?? false,
      profileStatus: response.user.profileStatus,
    },
  );
  await next();
  for (const cookie of headers.getSetCookie()) c.header("Set-Cookie", cookie, { append: true });
});

/**
 * ログインしていない要求と、退会済みの本人の要求を拒否する。
 * 後の処理では、`c.var.viewer`が`null`にならない。
 */
export const requireCookieSession = requireSession({ allowsClosedAccount: false });

/**
 * ログインしていない要求だけを拒否する。
 * 退会済みの本人にも許す、再開の操作と公開の情報の購読に使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開
 */
export const requireCookieSessionIncludingClosed = requireSession({ allowsClosedAccount: true });

/** 管理者でない本人の要求を拒否する。`requireCookieSession`の後に掛ける。 */
export const requireAppAdmin = withDocumentation(
  createMiddleware<ViewerEnv>(async (c, next) => {
    if (!c.var.viewer.isAppAdmin) throw new ApiError("PERMISSION_DENIED");
    await next();
  }),
  { responses: documentProblems("PERMISSION_DENIED") },
);

// --------------------------------------------------

function requireSession({
  allowsClosedAccount,
}: {
  allowsClosedAccount: boolean;
}): MiddlewareHandler<ViewerEnv> {
  return withDocumentation(
    createMiddleware<ViewerEnv>(async (c, next) => {
      const viewer: Viewer | null = c.var.viewer;
      if (!viewer) throw new ApiError("AUTHENTICATION_REQUIRED");
      if (viewer.profileStatus === "CLOSED" && !allowsClosedAccount) {
        throw new ApiError("ACCOUNT_CLOSED");
      }
      await next();
    }),
    {
      security: [{ cookieSession: [] }],
      responses: documentProblems(
        "AUTHENTICATION_REQUIRED",
        ...(allowsClosedAccount ? [] : (["ACCOUNT_CLOSED"] as const)),
      ),
    },
  );
}
