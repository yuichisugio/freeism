import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/admin/access";

import { APP_ADMIN_ROLE, USER_ROLE } from "../../../shared/contracts/auth.ts";

/**
 * Adminプラグインの権限。
 * 利用者の削除・なりすまし・属性の変更は、どのロールにも与えない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
export const accessControl = createAccessControl(defaultStatements);

export const roles = {
  [APP_ADMIN_ROLE]: accessControl.newRole({ user: ["list", "get", "set-role", "ban"] }),
  [USER_ROLE]: accessControl.newRole({ user: [] }),
};
