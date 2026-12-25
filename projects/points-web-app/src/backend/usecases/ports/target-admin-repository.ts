import type { UserAvailability } from "../../domain/users/app-admin";
import type { PersonProfile } from "../../domain/users/points-user";

/**
 * 対象ごとのOrganizationで、管理者を表す`member.role`。
 */
export type TargetAdminRole = "evaluationCriterionAdmin" | "packageAdmin" | "oauthClientAdmin";

/**
 * 対象（評価軸・パッケージ・OAuthクライアント）の管理者の1人。
 * `addedAt`は追加日時のUnixミリ秒とする。
 */
export interface TargetAdmin extends PersonProfile {
  memberId: string;
  addedAt: number;
}

/**
 * 操作者と対象の管理権限の関係。
 * `isAdmin`は対象のOrganizationに所属する管理者か、`isAppAdmin`はアプリ全体管理者かを表す。
 */
export interface TargetAccess {
  isAdmin: boolean;
  isAppAdmin: boolean;
}

/**
 * 管理者に追加する利用者の、表示名と状態。
 */
export interface AdminCandidate extends UserAvailability {
  name: string;
}

/**
 * 管理者の追加の結果。
 * 追加できた場合は、追加日時を持つ。
 * `OAUTH_CLIENT_LIMIT_REACHED`は、OAuthクライアントの追加先の管理件数が上限に達していることを表す。
 */
export type TargetAdminAddition =
  | { addedAt: number }
  | "LIMIT_REACHED"
  | "TARGET_UNAVAILABLE"
  | "OAUTH_CLIENT_LIMIT_REACHED";

/**
 * 対象ごとのOrganizationの管理者所属の保存先。
 * 追加・解除は、Better Authの標準のOrganizationのAPIで行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
export interface TargetAdminRepository {
  /**
   * 操作者と対象のOrganizationの管理権限の関係を返す。
   */
  findAccess(organizationId: string, userId: string): Promise<TargetAccess>;

  /**
   * 管理者を、追加日時の古い順、同じ時刻はユーザーIDの昇順で返す。
   */
  listAdmins(organizationId: string): Promise<TargetAdmin[]>;

  /**
   * 複数のOrganizationの管理者を、Organizationごとに`listAdmins`と同じ順で返す。
   * 管理者のいないOrganizationは含めない。
   */
  listAdminsByOrganization(organizationIds: readonly string[]): Promise<Map<string, TargetAdmin[]>>;

  /**
   * 管理者に追加する利用者を返す。
   * いなければ`null`を返す。
   */
  findCandidate(userId: string): Promise<AdminCandidate | null>;

  /**
   * 標準の`addMember`で管理者を追加し、追加日時を返す。
   * 人数の上限に達していれば`LIMIT_REACHED`、操作できない追加先なら`TARGET_UNAVAILABLE`、OAuthクライアントの追加先の管理件数が上限なら`OAUTH_CLIENT_LIMIT_REACHED`を返す。
   */
  add(organizationId: string, userId: string, role: TargetAdminRole): Promise<TargetAdminAddition>;

  /**
   * 管理者所属の行を削除する。
   */
  delete(memberId: string): Promise<void>;
}
