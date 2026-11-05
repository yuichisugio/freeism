import type { BetterAuthPlugin, GenericEndpointContext } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { tryGetContext } from "hono/context-storage";
import type { RequestIdVariables } from "hono/request-id";

import {
  type AppAdmin,
  APP_ADMIN_ROLE,
  isAppAdminLimitReached,
  isLastOperableAppAdmin,
  isOperableUser,
  type UserAvailability,
} from "../../domain/users/app-admin";
import type { AdminRoleChange } from "../../domain/notifications/notification";
import type { PointsStatus } from "../../domain/users/points-user";
import type { AuditEntry, LogWriter } from "../../usecases/ports/log-writer";
import type { NotificationRepository } from "../../usecases/ports/notification-repository";

/**
 * `/admin/list-users`で、一覧の中の検索・並べ替えに使える列。
 * 応答に含まれない非公開の列で利用者を探れないよう、全体管理者とログイン停止中の利用者の一覧に要る列に限る。
 * 標準は列を指定しない検索をメールで行うため、列の指定も求める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
const LIST_USERS_SEARCH_FIELDS: readonly unknown[] = ["name"];
const LIST_USERS_SORT_FIELDS: readonly unknown[] = ["name", "createdAt"];

/**
 * 監査を記録する、全体管理者の付与・解除とログイン停止・再開の経路。
 */
const AUDITED_PATHS: ReadonlySet<string | undefined> = new Set([
  "/admin/set-role",
  "/admin/ban-user",
  "/admin/unban-user",
]);

/**
 * 前処理で判定した全体管理者の付与・解除を、後処理へ渡すHonoの要求の文脈の変数。
 * ロールが変わらない要求では入れない。
 */
type AppAdminRoleChangeEnv = {
  Variables: { appAdminRoleChange?: { userId: string; change: AdminRoleChange } };
};

/**
 * 全体管理者（`appAdmin`）の付与・解除、ログイン停止、利用者の一覧の要求に、Pointsの規則を掛けるプラグインを作る。
 * Adminプラグインの標準の経路の前に検査し、付与・解除とログイン停止・再開の結果を監査ログへ記録する。
 * 要求者が`appAdmin`でなければ検査せず、標準の権限の検査に任せる。
 * 付与・解除でロールが変わったときは、Better Authの変更を確定した後に、変更された本人へ通知する。
 * 通知の保存の失敗は捕まえず、ロールの変更は残したまま失敗の応答にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 * @see ./app-admin-guards.worker.test.ts
 * @see ../../http/routes/admin-role-change-notification.worker.test.ts
 */
export function appAdminGuards({
  environment,
  logWriter,
  notifications,
}: {
  environment: string;
  logWriter: LogWriter;
  notifications: Pick<NotificationRepository, "saveAdminRoleChange">;
}) {
  /**
   * 付与・解除とログイン停止・再開の結果を、監査ログへ記録する。
   * 通信IDは、Better Authを呼んだHonoの要求の文脈から読む。
   */
  function audit(
    ctx: GenericEndpointContext,
    entry: Pick<AuditEntry, "outcome" | "code" | "nextStatus">,
  ): void {
    logWriter.audit({
      environment,
      requestId: tryGetContext<{ Variables: RequestIdVariables }>()?.var.requestId,
      operation: auditOperationOf(ctx),
      resourceType: "USER",
      ...entry,
    });
  }

  /**
   * 要求者が`appAdmin`のときだけ規則を検査し、拒否した要求を監査ログへ記録する前処理を作る。
   * 退会済みの本人は、先に動く共通の前処理が拒否する。
   */
  function guardForAppAdmin(guard: (ctx: GenericEndpointContext) => Promise<void>) {
    return createAuthMiddleware(async (ctx) => {
      const session = await getSessionFromCtx<{ role?: string | null }>(ctx, {
        disableRefresh: true,
      });
      if (session?.user.role !== APP_ADMIN_ROLE) return;
      try {
        await guard(ctx);
      } catch (error) {
        if (isAPIError(error) && AUDITED_PATHS.has(ctx.path)) {
          audit(ctx, { outcome: "REJECTED", code: errorCodeOf(error) });
        }
        throw error;
      }
    });
  }

  return {
    id: "app-admin-guards",
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === "/admin/set-role",
          handler: guardForAppAdmin(guardSetRole),
        },
        {
          matcher: (ctx) => ctx.path === "/admin/ban-user",
          handler: guardForAppAdmin(guardBanUser),
        },
        {
          matcher: (ctx) => ctx.path === "/admin/list-users",
          handler: guardForAppAdmin(guardListUsers),
        },
      ],
      after: [
        {
          matcher: (ctx) => AUDITED_PATHS.has(ctx.path),
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned;
            if (isAPIError(returned)) {
              audit(ctx, { outcome: "REJECTED", code: errorCodeOf(returned) });
              return;
            }
            audit(ctx, { outcome: "SUCCESS", code: "OK", nextStatus: banStatusOf(ctx.path) });
            const roleChange = tryGetContext<AppAdminRoleChangeEnv>()?.var.appAdminRoleChange;
            if (ctx.path === "/admin/set-role" && roleChange !== undefined) {
              await notifications.saveAdminRoleChange({
                ...roleChange,
                target: { type: "APP" },
                at: Date.now(),
              });
            }
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}

// --------------------------------------------------

/**
 * 全体管理者の付与では人数と追加先の状態を、解除では操作できる`appAdmin`が残ることを確かめる。
 * 1人に複数のロールを持たせないため、`role`の配列の指定を拒否する。
 * 受け付けた要求でロールが変わるなら、付与か解除かを要求の文脈へ入れ、後処理の通知に渡す。
 */
async function guardSetRole(ctx: GenericEndpointContext): Promise<void> {
  if (Array.isArray(ctx.body?.role)) throw validationError("role must be a single role");
  // 標準と同じく、`userId`を文字列に変換して対象を決める。
  const targetId = String(ctx.body?.userId);
  const appAdmins = await listAppAdmins(ctx);
  const grants = ctx.body?.role === APP_ADMIN_ROLE;
  if (!grants) {
    if (isLastOperableAppAdmin(appAdmins, targetId)) {
      throw conflict("ADMIN_CHANGE_LAST_ADMIN", "The last operable app admin must remain");
    }
  } else {
    const target = await findUserAvailability(ctx, targetId);
    if (target === null || !isOperableUser(target)) {
      throw conflict("ADMIN_TARGET_UNAVAILABLE", "The user cannot become an app admin");
    }
    if (isAppAdminLimitReached(appAdmins, targetId)) {
      throw conflict("ADMIN_LIMIT_REACHED", "The number of app admins has reached the limit");
    }
  }
  const isAppAdmin = appAdmins.some((appAdmin) => appAdmin.userId === targetId);
  if (grants !== isAppAdmin) {
    tryGetContext<AppAdminRoleChangeEnv>()?.set("appAdminRoleChange", {
      userId: targetId,
      change: grants ? "ADDED" : "REMOVED",
    });
  }
}

/**
 * ログイン停止に期限を設けないため、期限つきの停止を拒否する。
 * 標準で本人は停止できず、要求者は操作できる`appAdmin`のため、停止で操作できる`appAdmin`はいなくならない。
 */
async function guardBanUser(ctx: GenericEndpointContext): Promise<void> {
  if (ctx.body?.banExpiresIn !== undefined) throw validationError("banExpiresIn is not supported");
}

/**
 * 利用者の一覧を、全体管理者（`role`が`appAdmin`）とログイン停止中（`banned`が`true`）の2つに限る。
 * 一覧の中の検索・並べ替えには、許した列だけを使わせる。
 * 同じ名前を繰り返したクエリは配列になるため、値は文字列との厳密な一致で比べる。
 * 検索は、標準と同じく`searchValue`があるときに行う要求と判定する。
 */
async function guardListUsers(ctx: GenericEndpointContext): Promise<void> {
  const query = ctx.query ?? {};
  const listsAppAdmins = query.filterField === "role" && query.filterValue === APP_ADMIN_ROLE;
  const listsBannedUsers = query.filterField === "banned" && query.filterValue === "true";
  if (!(listsAppAdmins || listsBannedUsers) || (query.filterOperator ?? "eq") !== "eq") {
    throw validationError("filter must be role=appAdmin or banned=true");
  }
  if (query.searchValue && !LIST_USERS_SEARCH_FIELDS.includes(query.searchField)) {
    throw validationError("searchField must be name");
  }
  if (query.sortBy !== undefined && !LIST_USERS_SORT_FIELDS.includes(query.sortBy)) {
    throw validationError("sortBy must be name or createdAt");
  }
}

/**
 * 全体管理者の全員を、操作できるかの判定に使う状態とともに読む。
 * 人数は最大20人のため、全員を読む。
 */
async function listAppAdmins(ctx: GenericEndpointContext): Promise<AppAdmin[]> {
  const rows = await ctx.context.adapter.findMany<{
    id: string;
    pointsStatus: PointsStatus;
    banned: boolean | null;
  }>({
    model: "user",
    where: [{ field: "role", value: APP_ADMIN_ROLE }],
    select: ["id", "pointsStatus", "banned"],
  });
  return rows.map((row) => ({
    userId: row.id,
    pointsStatus: row.pointsStatus,
    banned: row.banned === true,
  }));
}

/**
 * 利用者の状態を読む。
 * 利用者がいなければ`null`を返す。
 */
async function findUserAvailability(
  ctx: GenericEndpointContext,
  userId: string,
): Promise<UserAvailability | null> {
  const row = await ctx.context.adapter.findOne<{
    pointsStatus: PointsStatus;
    banned: boolean | null;
  }>({
    model: "user",
    where: [{ field: "id", value: userId }],
    select: ["pointsStatus", "banned"],
  });
  return row === null ? null : { pointsStatus: row.pointsStatus, banned: row.banned === true };
}

/**
 * 要求の経路に対応する、監査の処理名を返す。
 */
function auditOperationOf(ctx: GenericEndpointContext): string {
  if (ctx.path === "/admin/ban-user") return "banUser";
  if (ctx.path === "/admin/unban-user") return "unbanUser";
  return ctx.body?.role === APP_ADMIN_ROLE ? "grantAppAdmin" : "revokeAppAdmin";
}

/**
 * ログイン停止・再開の経路なら、変更後のログイン停止の状態を返す。
 */
function banStatusOf(path: string | undefined): string | undefined {
  if (path === "/admin/ban-user") return "BANNED";
  if (path === "/admin/unban-user") return "UNBANNED";
  return undefined;
}

/**
 * 拒否の`APIError`から、監査に記録するコードを返す。
 * コードを持たない標準の拒否は、状態の名前とする。
 */
function errorCodeOf(error: APIError): string {
  return error.body?.code ?? String(error.status);
}

/**
 * 標準のAPIの形式で、規則に合わない要求を拒否する`409`を作る。
 */
function conflict(code: string, message: string): APIError {
  return new APIError("CONFLICT", { code, message });
}

/**
 * 標準の入力検証と同じ形式の`400 VALIDATION_ERROR`を作る。
 */
function validationError(message: string): APIError {
  return new APIError("BAD_REQUEST", { code: "VALIDATION_ERROR", message });
}
