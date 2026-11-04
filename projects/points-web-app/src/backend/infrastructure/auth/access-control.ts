import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements as adminStatements } from "better-auth/plugins/admin/access";

/**
 * アプリ全体管理者のロール名。
 * Adminプラグインの`user.role`へ保存する。
 */
export const APP_ADMIN_ROLE = "appAdmin";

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
    user: adminAccessControl.newRole({ user: [], session: [] }),
  },
};

// --------------------------------------------------

const organizationAccessControl = createAccessControl({ member: ["delete"] });

/**
 * 対象の管理者の権限。
 * 管理者所属の追加・退出はPointsのサーバーが確かめてから標準のAPIを呼ぶため、標準の`removeMember`に要る権限だけを与える。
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
