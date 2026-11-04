import type { PointsStatus } from "./points-user";

/**
 * アプリ全体管理者のロール名。
 * Adminプラグインの`user.role`へ保存する。
 */
export const APP_ADMIN_ROLE = "appAdmin";

/**
 * 通常の利用者のロール名。
 * Adminプラグインの`defaultRole`の既定値とし、退会で全体管理者を解除するときにも戻す。
 */
export const USER_ROLE = "user";

/**
 * アプリ全体管理者の上限人数。
 * ログイン停止中の`appAdmin`も含めて数える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
const APP_ADMIN_LIMIT = 20;

/**
 * 管理操作を行えるかの判定に使う、利用者の状態。
 */
export interface UserAvailability {
  pointsStatus: PointsStatus;
  banned: boolean;
}

/**
 * 全体管理者の1人と、その状態。
 */
export interface AppAdmin extends UserAvailability {
  userId: string;
}

/**
 * 利用者が操作できる状態か（Pointsの状態が`ACTIVE`で、ログイン停止中ではない）を判定する。
 * 管理者の追加先の条件と、残る`appAdmin`の数え方に使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
export function isOperableUser(user: UserAvailability): boolean {
  return user.pointsStatus === "ACTIVE" && !user.banned;
}

/**
 * 対象の利用者を全体管理者から外すと、操作できる`appAdmin`がいなくなるかを判定する。
 * 全体管理者の解除・退会で使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 * @see ./app-admin.test.ts
 */
export function isLastOperableAppAdmin(appAdmins: readonly AppAdmin[], userId: string): boolean {
  const operableIds = appAdmins.filter(isOperableUser).map((appAdmin) => appAdmin.userId);
  return operableIds.length === 1 && operableIds[0] === userId;
}

/**
 * 対象の利用者を全体管理者に加えると、上限人数を超えるかを判定する。
 * 既に全体管理者の利用者は、人数を増やさない。
 * @see ./app-admin.test.ts
 */
export function isAppAdminLimitReached(appAdmins: readonly AppAdmin[], userId: string): boolean {
  return (
    appAdmins.length >= APP_ADMIN_LIMIT && !appAdmins.some((appAdmin) => appAdmin.userId === userId)
  );
}
