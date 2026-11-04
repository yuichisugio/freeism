import type { AppAdmin } from "../../domain/users/app-admin";
import type { PersonProfile, PointsUser, ProfileSettings } from "../../domain/users/points-user";

/**
 * Pointsの利用者の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export interface UserRepository {
  /**
   * 利用者の利用状態とプロフィールの設定を返す。
   * 利用者がいなければ`null`を返す。
   */
  findPointsUser(userId: string): Promise<PointsUser | null>;

  /**
   * 更新者などとして表示する人物を、ユーザーIDごとに返す。
   * 存在しない利用者は含めない。
   */
  findPeople(userIds: readonly string[]): Promise<Map<string, PersonProfile>>;

  /**
   * 指定した表示名・説明・公開設定だけを1つの原子処理で上書きし、保存後の利用者を返す。
   * 存在する利用者だけを指定する。
   */
  updateProfileSettings(userId: string, changes: Partial<ProfileSettings>): Promise<PointsUser>;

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
