import type { OperationOutcome } from "./logger.ts";

type ProfileStatus = "ACTIVE" | "CLOSED";
type LoginStatus = "ACTIVE" | "BANNED";

/**
 * 監査に残す操作と、変更した状態。
 * 操作者と対象のIDは入れない。
 */
export type AuditEntry = {
  requestId: string;
  outcome: OperationOutcome;
  /** 拒否・失敗の、安定したエラーコード。 */
  code?: string;
} & (
  | { operation: "set-role" }
  | {
      operation: "ban-user" | "unban-user";
      previousStatus?: LoginStatus;
      nextStatus?: LoginStatus;
    }
  | {
      operation: "closeAccount" | "reopenAccount";
      previousStatus?: ProfileStatus;
      nextStatus?: ProfileStatus;
    }
);

/**
 * 管理者の変更、ログインの停止・再開、退会・再開を記録する。
 * 成功はD1の確定の後、拒否は拒否の確定の後に呼ぶ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 */
export interface AuditLog {
  record(entry: AuditEntry): void;
}
