import type { AuditContext, LogWriter } from "../ports/log-writer";
import type { UserRepository } from "../ports/user-repository";

/**
 * 再開の確定の結果。
 */
export interface ReopenedAccount {
  userId: string;
  pointsStatus: "ACTIVE";
}

/**
 * 退会済みの本人の再開を確定し、状態を変えた場合だけ監査ログへ記録する。
 * 既に`ACTIVE`なら何も変えずに同じ結果を返すため、再送でも固定情報を二重に初期化しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開のapi
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 * @see ../../http/routes/account-closure-routes.worker.test.ts
 */
export async function reopenAccount(
  { users, logWriter }: { users: UserRepository; logWriter: LogWriter },
  { userId, audit }: { userId: string; audit: AuditContext },
): Promise<ReopenedAccount> {
  if (await users.reopenAccount(userId)) {
    logWriter.audit({
      ...audit,
      operation: "reopenAccount",
      resourceType: "USER",
      outcome: "SUCCESS",
      code: "OK",
      previousStatus: "CLOSED",
      nextStatus: "ACTIVE",
    });
  }
  return { userId, pointsStatus: "ACTIVE" };
}
