import { isLastOperableAppAdmin } from "../../domain/users/app-admin";
import type { AdminMembership, UserRepository } from "../ports/user-repository";

/**
 * 退会の確認の結果。
 */
export interface AccountClosurePreview {
  closable: boolean;
  adminMemberships: AdminMembership[];
}

/**
 * 本人が退会できるかと、退会で解除する管理者所属を返す。
 * 管理者所属は、全体管理者・評価軸・パッケージの順とし、同じ種類は名前・IDの順とする。
 * 操作できる最後の`appAdmin`は退会できない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 * @see ../../http/routes/account-closure-routes.worker.test.ts
 */
export async function previewAccountClosure(
  users: UserRepository,
  userId: string,
): Promise<AccountClosurePreview> {
  const [appAdmins, memberships] = await Promise.all([
    users.listAppAdmins(),
    users.listAdminMemberships(userId),
  ]);
  const isAppAdmin = appAdmins.some((appAdmin) => appAdmin.userId === userId);
  return {
    closable: !isLastOperableAppAdmin(appAdmins, userId),
    adminMemberships: [
      ...(isAppAdmin ? [{ targetType: "APP" as const, targetId: null, name: null }] : []),
      ...memberships,
    ],
  };
}
