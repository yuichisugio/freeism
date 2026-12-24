import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../app-env.ts";

/** Better Authの標準APIで行う管理者の操作と、成功したときの状態の変化。 */
type AdminOperation =
  | { operation: "set-role" }
  | { operation: "ban-user" | "unban-user"; nextStatus: "ACTIVE" | "BANNED" };

/**
 * 管理者の操作の成功・拒否・失敗を、応答が確定した後に監査へ残す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 */
export function auditAdminOperation(change: AdminOperation) {
  return createMiddleware<AppEnv>(async (c, next) => {
    await next();
    const { auditLog } = c.var.dependencies;
    const { requestId } = c.var;
    if (c.res.ok) {
      auditLog.record({ requestId, outcome: "SUCCEEDED", ...change });
      return;
    }
    // 未ログインの401は、本文が空になる。
    const body = await c.res.clone().text();
    const { code }: { code?: string } = body ? JSON.parse(body) : {};
    auditLog.record({
      requestId,
      operation: change.operation,
      outcome: c.res.status >= 500 ? "FAILED" : "REJECTED",
      ...(code && { code }),
    });
  });
}

/**
 * 本人の退会と再開の成功・拒否・失敗を、応答が確定した後に監査へ残す。
 * すでに利用中の本人の再開は、状態を変えないため残さない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 */
export function auditAccountStatusChange({
  operation,
  nextStatus,
}: {
  operation: "closeAccount" | "reopenAccount";
  nextStatus: "ACTIVE" | "CLOSED";
}) {
  return createMiddleware<AppEnv>(async (c, next) => {
    await next();
    const { dependencies, requestId, errorCode, viewer } = c.var;
    if (!c.res.ok) {
      dependencies.auditLog.record({
        requestId,
        operation,
        outcome: c.res.status >= 500 ? "FAILED" : "REJECTED",
        code: errorCode,
      });
      return;
    }
    const previousStatus = viewer!.profileStatus;
    if (previousStatus === nextStatus) return;
    dependencies.auditLog.record({
      requestId,
      operation,
      outcome: "SUCCEEDED",
      previousStatus,
      nextStatus,
    });
  });
}
