import {
  ACCOUNTS_APPLICATION_NAME,
  type AccountsConnectionStatus,
  redirectUriOf,
} from "../../domain/accounts-connections/accounts-connection";
import { toRfc3339 } from "../../domain/time/rfc3339";
import type { AccountsConnection } from "../ports/accounts-connection-repository";
import type { AccountsPublicJwk } from "../ports/accounts-gateway";
import type { UserRepository } from "../ports/user-repository";
import { UsecaseError } from "../usecase-error";

/**
 * 接続先の、利用者が選ぶときに使う表示。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1accounts-connections
 */
export interface AccountsConnectionView {
  id: string;
  origin: string;
  displayName: string;
  status: AccountsConnectionStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * Accountsへの登録用の情報。
 * `jwks`は、署名用の公開JWKだけを持つ。
 */
export interface AccountsConnectionRegistration {
  applicationName: string;
  applicationUrl: string;
  redirectUri: string;
  jwks: { keys: AccountsPublicJwk[] };
}

/**
 * `appAdmin`に返す、Client IDと登録用の情報を加えた接続先の表示。
 * 取り下げた接続先の`registration`は`null`とする。
 */
export interface AdminAccountsConnectionView extends AccountsConnectionView {
  clientId: string | null;
  registration: AccountsConnectionRegistration | null;
}

/**
 * 利用者が`appAdmin`でなければ、`PERMISSION_DENIED`で止める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理操作の認証権限
 */
export async function requireAppAdmin(
  users: Pick<UserRepository, "isAppAdmin">,
  userId: string,
): Promise<void> {
  if (!(await users.isAppAdmin(userId))) throw new UsecaseError("PERMISSION_DENIED");
}

/**
 * 接続先を、Client IDと登録用の情報を省いた表示にする。
 */
export function describeAccountsConnection(connection: AccountsConnection): AccountsConnectionView {
  return {
    id: connection.id,
    origin: connection.origin,
    displayName: connection.displayName,
    status: connection.status,
    version: connection.version,
    createdAt: toRfc3339(connection.createdAt),
    updatedAt: toRfc3339(connection.updatedAt),
  };
}

/**
 * 接続先を、`appAdmin`に返す表示にする。
 * `appOrigin`は、登録するアプリのURLと連携完了URLの起点とするPointsのoriginとする。
 */
export function describeAccountsConnectionForAdmin(
  connection: AccountsConnection,
  appOrigin: string,
): AdminAccountsConnectionView {
  return {
    ...describeAccountsConnection(connection),
    clientId: connection.clientId,
    registration:
      connection.status === "WITHDRAWN"
        ? null
        : {
            applicationName: ACCOUNTS_APPLICATION_NAME,
            applicationUrl: appOrigin,
            redirectUri: redirectUriOf(appOrigin, connection.id),
            jwks: { keys: [connection.signingPublicJwk] },
          },
  };
}
