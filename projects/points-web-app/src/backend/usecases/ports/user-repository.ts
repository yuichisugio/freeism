import type { AppAdmin } from "../../domain/users/app-admin";

/**
 * Pointsの利用者の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export interface UserRepository {
  /**
   * 全体管理者（`appAdmin`）の全員を、操作できるかの判定に使う状態とともに返す。
   */
  listAppAdmins(): Promise<AppAdmin[]>;

  /**
   * 退会を一括確定する。
   * 固定情報を初期値へ戻し、`CLOSED`にし、全体管理者を解除し、本人の全セッションを削除する。
   * 失敗した場合は全件を反映しない。
   */
  closeAccount(userId: string): Promise<void>;

  /**
   * 本人が`CLOSED`の場合だけ、`ACTIVE`への変更と固定情報の初期化を一括確定する。
   * 変更したかを返す。
   */
  reopenAccount(userId: string): Promise<boolean>;
}
