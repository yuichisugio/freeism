import { isLastOperableAppAdmin } from "../../domain/users/app-admin";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import type { UserRepository } from "../ports/user-repository";
import { UsecaseError } from "../usecase-error";

/**
 * 退会の確定の結果。
 */
export interface ClosedAccount {
  userId: string;
  pointsStatus: "CLOSED";
}

/**
 * 本人の退会を確定し、成功と拒否を監査ログへ記録する。
 * 操作できる最後の`appAdmin`なら`ACCOUNT_CLOSE_LAST_ADMIN`で拒否し、情報を変えない。
 * 評価軸・パッケージの管理者所属は、最後の1人でも解除する。
 * Accounts連携も同じ確定で解除し、成功の監査は解除件数（0件を含む）を`ACCOUNTS_LINKS_RELEASED`で1件にまとめる。
 * 退会は利用中の本人だけが呼べるため、変更前の状態は`ACTIVE`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 * @see ../../http/routes/account-closure-routes.worker.test.ts
 */
export async function closeAccount(
  { users, logWriter }: { users: UserRepository; logWriter: LogWriter },
  { userId, audit }: { userId: string; audit: AuditContext },
): Promise<ClosedAccount> {
  const auditEntry = { ...audit, operation: "closeAccount", resourceType: "USER" };
  if (isLastOperableAppAdmin(await users.listAppAdmins(), userId)) {
    logWriter.audit({ ...auditEntry, outcome: "REJECTED", code: "ACCOUNT_CLOSE_LAST_ADMIN" });
    throw new UsecaseError("ACCOUNT_CLOSE_LAST_ADMIN");
  }
  const releasedLinkCount = await users.closeAccount(userId, Date.now());
  logWriter.audit({
    ...auditEntry,
    outcome: "SUCCESS",
    code: "ACCOUNTS_LINKS_RELEASED",
    releasedLinkCount,
    previousStatus: "ACTIVE",
    nextStatus: "CLOSED",
  });
  return { userId, pointsStatus: "CLOSED" };
}
