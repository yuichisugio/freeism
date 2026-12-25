import type { PointAmountVisibilityChange } from "../../domain/points/point-account";
import type { AppAdmin } from "../../domain/users/app-admin";
import type { PersonProfile, PointsUser, ProfileSettings } from "../../domain/users/points-user";

/**
 * 退会で解除する管理者所属の1件。
 * `APP`は全体管理者のロールを表し、対象のIDと名前を持たない。
 */
export interface AdminMembership {
  targetType: "APP" | "EVALUATION_CRITERION" | "POINT_PACKAGE" | "OAUTH_CLIENT";
  targetId: string | null;
  name: string | null;
}

/**
 * 本人が保存するプロフィールの設定の変更。
 * `settings`は送った項目だけを持ち、`amountVisibilities`は本人が口座を持つ評価軸だけを重複なく持つ。
 * `now`は金額の公開設定の更新日時（Unixミリ秒）とする。
 */
export interface ProfileSettingsUpdate {
  settings: Partial<ProfileSettings>;
  amountVisibilities: readonly PointAmountVisibilityChange[];
  now: number;
}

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
   * 指定した表示名・説明・公開設定と、評価軸ごとの金額の公開設定だけを1つの原子処理で上書きし、保存後の利用者を返す。
   * 金額の公開設定の行がない評価軸は、両方とも非公開の行を用意してから上書きする。
   * 存在する利用者だけを指定する。
   */
  updateProfileSettings(userId: string, update: ProfileSettingsUpdate): Promise<PointsUser>;

  /**
   * 利用者が全体管理者（`appAdmin`）かを返す。
   */
  isAppAdmin(userId: string): Promise<boolean>;

  /**
   * 全体管理者（`appAdmin`）の全員を、操作できるかの判定に使う状態とともに返す。
   */
  listAppAdmins(): Promise<AppAdmin[]>;

  /**
   * 本人の評価軸・パッケージの管理者所属を、対象の種類・名前・IDの順に返す。
   * 全体管理者のロールは含めない。
   */
  listAdminMemberships(userId: string): Promise<AdminMembership[]>;

  /**
   * 退会を一括確定し、解除したAccounts連携の件数を返す。
   * 固定情報を初期値へ戻し、`CLOSED`にし、全体管理者と全管理者所属を解除し、本人の全セッションを削除する。
   * 外部アプリへの本人の認可（OAuthの同意・Refresh Token・保存したAccess Token）を削除し、OAuthクライアントは残す。
   * Accounts連携の標準Accountの行を削除し、ログイン用のアカウントは残す。
   * 評価軸ごとの金額の公開設定と本人の受信通知を削除し、残高・累計評価額は残す。
   * 自動分配が有効か登録を持つなら、`now`（Unixミリ秒）から適用する登録0件・無効のバージョンを足して解除する。
   * 失敗した場合は全件を反映しない。
   */
  closeAccount(userId: string, now: number): Promise<number>;

  /**
   * 本人が`CLOSED`の場合だけ、`ACTIVE`への変更と固定情報の初期化を一括確定する。
   * 変更したかを返す。
   */
  reopenAccount(userId: string): Promise<boolean>;
}
