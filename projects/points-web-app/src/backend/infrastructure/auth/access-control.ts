import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements as adminStatements } from "better-auth/plugins/admin/access";

import { APP_ADMIN_ROLE, USER_ROLE } from "../../domain/users/app-admin";

const adminAccessControl = createAccessControl(adminStatements);

/**
 * Adminプラグインのアクセス制御。
 * `appAdmin`には利用者の一覧・ロールの変更・ログイン停止だけを与え、通常の利用者の`user`には権限を与えない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
export const adminAccess = {
  ac: adminAccessControl,
  roles: {
    [APP_ADMIN_ROLE]: adminAccessControl.newRole({ user: ["list", "set-role", "ban"] }),
    [USER_ROLE]: adminAccessControl.newRole({ user: [], session: [] }),
  },
};

// --------------------------------------------------

const organizationAccessControl = createAccessControl({ member: ["delete"] });

/**
 * 対象の管理者の権限。
 * 管理者所属の追加・解除の権限はPointsのサーバーが確かめるため、Organizationプラグインのアクセス制御に要る最小の権限だけを与える。
 */
const targetAdminRole = organizationAccessControl.newRole({ member: ["delete"] });

/**
 * Organizationプラグインのアクセス制御。
 * 評価軸・パッケージ・OAuthクライアントの管理者を、それぞれのOrganizationの`member.role`で表す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
export const organizationAccess = {
  ac: organizationAccessControl,
  roles: {
    evaluationCriterionAdmin: targetAdminRole,
    packageAdmin: targetAdminRole,
    oauthClientAdmin: targetAdminRole,
  },
};
