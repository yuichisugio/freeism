import type { UserAvailability } from "../../domain/users/app-admin";
import type { PersonProfile } from "../../domain/users/points-user";

/**
 * 対象ごとのOrganizationで、管理者を表す`member.role`。
 */
export type TargetAdminRole = "evaluationCriterionAdmin" | "packageAdmin";

/**
 * 対象（評価軸・パッケージ）の管理者の1人。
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
 */
export type TargetAdminAddition = { addedAt: number } | "LIMIT_REACHED" | "TARGET_UNAVAILABLE";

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
   * 管理者に追加する利用者を返す。
   * いなければ`null`を返す。
   */
  findCandidate(userId: string): Promise<AdminCandidate | null>;

  /**
   * 標準の`addMember`で管理者を追加し、追加日時を返す。
   * 人数の上限に達していれば`LIMIT_REACHED`、操作できない追加先なら`TARGET_UNAVAILABLE`を返す。
   */
  add(organizationId: string, userId: string, role: TargetAdminRole): Promise<TargetAdminAddition>;

  /**
   * 対象のOrganizationに所属する操作者として、標準の`removeMember`で管理者所属を解除する。
   */
  removeAsMember(organizationId: string, memberId: string): Promise<void>;

  /**
   * 所属していない`appAdmin`の解除として、管理者所属の行を削除する。
   */
  delete(memberId: string): Promise<void>;
}
