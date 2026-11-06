import type { AnnouncementTarget } from "../../domain/notifications/announcement";
import { toRfc3339 } from "../../domain/time/rfc3339";
import { isOperableUser } from "../../domain/users/app-admin";
import { describePerson, type PersonView } from "../../domain/users/points-user";
import type { NotificationRepository } from "../ports/notification-repository";
import type {
  TargetAccess,
  TargetAdmin,
  TargetAdminRepository,
  TargetAdminRole,
} from "../ports/target-admin-repository";
import { UsecaseError } from "../usecase-error";

/**
 * 管理者の追加・解除が使う保存先。
 * `notifications`は、変更された本人への通知を保存する。
 */
export interface TargetAdminChangeDependencies {
  admins: TargetAdminRepository;
  notifications: Pick<NotificationRepository, "saveAdminRoleChange">;
}

/**
 * 管理者の1人の表示。
 */
export type AdminView = PersonView & { addedAt: string };

/**
 * 管理者の追加の結果の、管理者の表示。
 * 対象の管理者・`appAdmin`へ返すため、非公開の人物も表示する。
 */
export type AddedAdminView = Extract<AdminView, { hidden: false }>;

/**
 * 操作者がその対象を管理できるか（対象の管理者か`appAdmin`か）を判定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
export function canManage(access: TargetAccess): boolean {
  return access.isAdmin || access.isAppAdmin;
}

/**
 * 管理者の1人を、閲覧者に表示できる形にする。
 * 対象の管理者・`appAdmin`が閲覧する管理用の範囲（`revealsPrivate`）では、非公開の人物も表示する。
 */
export function describeAdmin(admin: TargetAdmin, revealsPrivate: boolean): AdminView {
  return { ...describePerson(admin, revealsPrivate), addedAt: toRfc3339(admin.addedAt) };
}

/**
 * 対象のOrganizationに管理者を追加し、追加した管理者と、新しく追加したかを返す。
 * 追加先は、存在し、Pointsの状態が`ACTIVE`で、ログイン停止中ではない利用者に限り、ほかは`ADMIN_TARGET_UNAVAILABLE`とする。
 * 既に管理者の利用者は、所属を重ねずにその管理者を返す。
 * 標準の`addMember`は既存の所属と人数をフックより先に判定するため、追加先の条件と既存の所属を先に判定する。
 * 管理者が20人に達していれば`ADMIN_LIMIT_REACHED`、OAuthクライアントの追加先の管理件数が5件に達していれば`OAUTH_CLIENT_LIMIT_REACHED`とする。
 * 新しく追加したときだけ、管理者の所属を確定した後に、追加した本人へ通知する。
 * 通知の保存に失敗しても追加は残り、失敗を呼び出し元へ伝える。
 * 操作者の管理権限は、呼び出し元が先に確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通知apiと確定処理
 * @see ../../http/routes/admin-role-change-notification.worker.test.ts
 */
export async function addTargetAdmin(
  { admins, notifications }: TargetAdminChangeDependencies,
  {
    organizationId,
    target,
    userId,
    role,
  }: { organizationId: string; target: AnnouncementTarget; userId: string; role: TargetAdminRole },
): Promise<{ admin: AddedAdminView; created: boolean }> {
  const candidate = await admins.findCandidate(userId);
  if (candidate === null || !isOperableUser(candidate)) {
    throw new UsecaseError("ADMIN_TARGET_UNAVAILABLE");
  }
  const existing = (await admins.listAdmins(organizationId)).find(
    (admin) => admin.userId === userId,
  );
  if (existing !== undefined) {
    return {
      admin: { hidden: false, userId, name: existing.name, addedAt: toRfc3339(existing.addedAt) },
      created: false,
    };
  }
  const added = await admins.add(organizationId, userId, role);
  if (added === "LIMIT_REACHED") throw new UsecaseError("ADMIN_LIMIT_REACHED");
  if (added === "TARGET_UNAVAILABLE") throw new UsecaseError("ADMIN_TARGET_UNAVAILABLE");
  if (added === "OAUTH_CLIENT_LIMIT_REACHED") throw new UsecaseError("OAUTH_CLIENT_LIMIT_REACHED");
  await notifications.saveAdminRoleChange({ userId, target, change: "ADDED", at: Date.now() });
  return {
    admin: { hidden: false, userId, name: candidate.name, addedAt: toRfc3339(added.addedAt) },
    created: true,
  };
}

/**
 * 対象のOrganizationの管理者を解除する。
 * 自分の`userId`の指定は本人の退出とし、最後の管理者の解除・退出も拒否しない。
 * 指定した利用者がその対象の管理者でなければ`RESOURCE_NOT_FOUND`とする。
 * 管理者所属の行を削除する。
 * 解除を確定した後に、解除された本人へ通知する。
 * 操作者の管理権限は、呼び出し元が先に確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 * @see ../../http/routes/admin-role-change-notification.worker.test.ts
 */
export async function removeTargetAdmin(
  { admins, notifications }: TargetAdminChangeDependencies,
  {
    organizationId,
    target,
    userId,
  }: { organizationId: string; target: AnnouncementTarget; userId: string },
): Promise<void> {
  const removed = (await admins.listAdmins(organizationId)).find(
    (admin) => admin.userId === userId,
  );
  if (removed === undefined) throw new UsecaseError("RESOURCE_NOT_FOUND");
  await admins.delete(removed.memberId);
  await notifications.saveAdminRoleChange({ userId, target, change: "REMOVED", at: Date.now() });
}
