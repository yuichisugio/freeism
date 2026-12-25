import type { AccountsConnectionStatus } from "../../domain/accounts-connections/accounts-connection";
import type { StoredAccountsConnection } from "../ports/accounts-connection-repository";
import type { AuditContext } from "../ports/log-writer";
import { runAudited } from "../run-audited";
import { UsecaseError, type UsecaseErrorCode } from "../usecase-error";
import {
  type AdminAccountsConnectionView,
  describeAccountsConnectionForAdmin,
  requireAppAdmin,
} from "./accounts-connection-view";
import { rethrowAccountsFailure } from "./accounts-dependency-failure";
import type { AccountsConnectionManagementDependencies } from "./create-accounts-connection";

/**
 * 接続先の変更。
 * `ACTIVE`は有効化でClient IDを必須とし、`WITHDRAWN`は取り下げとする。
 */
export type AccountsConnectionStatusChange =
  | { status: "ACTIVE"; expectedVersion: number; clientId: string }
  | { status: "WITHDRAWN"; expectedVersion: number };

/**
 * 接続先の変更の入力。
 * `appOrigin`は、登録用の情報に使うPointsのoriginとする。
 */
export interface AccountsConnectionUpdate {
  id: string;
  actorId: string;
  change: AccountsConnectionStatusChange;
  appOrigin: string;
  audit: AuditContext;
}

/**
 * 変更の結果と、監査に記録する状態の変化・解除した連携の件数。
 */
interface AccountsConnectionUpdateResult {
  view: AdminAccountsConnectionView;
  previousStatus: AccountsConnectionStatus;
  releasedLinkCount?: number;
}

/**
 * `appAdmin`が、接続先を有効化する、または取り下げる。
 * 存在・状態・`version`の順に検査し、二度押しの2回目は状態の失敗で止める。
 * 有効化は、メタデータを取得し直し、Client IDと保存した鍵でAccess Tokenを取得できた場合だけ保存する。
 * 取り下げは、その接続先のユーザー連携を同じ原子処理で削除し、解除した件数を監査ログへ記録する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1adminaccounts-connectionsaccountsconnectionid
 * @see ../../http/routes/accounts-connection-routes.worker.test.ts
 */
export async function updateAccountsConnection(
  dependencies: AccountsConnectionManagementDependencies,
  { id, actorId, change, appOrigin, audit }: AccountsConnectionUpdate,
): Promise<AdminAccountsConnectionView> {
  const { view } = await runAudited(
    dependencies.logWriter,
    { ...audit, operation: "updateAccountsConnection", resourceType: "ACCOUNTS_CONNECTION" },
    async () => {
      await requireAppAdmin(dependencies.users, actorId);
      const connection = await dependencies.connections.find(id);
      throwIfUnchangeable(connection, change);
      return change.status === "ACTIVE"
        ? activate(dependencies, connection, change.clientId, appOrigin)
        : withdraw(dependencies, connection, appOrigin);
    },
    ({ previousStatus, releasedLinkCount }) => ({
      previousStatus,
      nextStatus: change.status,
      ...(releasedLinkCount === undefined
        ? {}
        : { code: "ACCOUNTS_LINKS_RELEASED", releasedLinkCount }),
    }),
  );
  return view;
}

// --------------------------------------------------

/**
 * 登録待ちの接続先を、検証に成功した場合だけ利用可能にする。
 */
async function activate(
  { connections, gateway }: AccountsConnectionManagementDependencies,
  connection: StoredAccountsConnection,
  clientId: string,
  appOrigin: string,
): Promise<AccountsConnectionUpdateResult> {
  await gateway.verifyDiscovery(connection.origin).catch(rethrowAccountsFailure);
  // 登録待ちの行は、CHECK制約により秘密鍵の暗号文を必ず持つ。
  await gateway
    .verifyClient({
      id: connection.id,
      origin: connection.origin,
      clientId,
      signingPublicJwk: connection.signingPublicJwk,
      signingPrivateKeyCiphertext: connection.signingPrivateKeyCiphertext!,
      dpopPublicJwk: connection.dpopPublicJwk,
      dpopPrivateKeyCiphertext: connection.dpopPrivateKeyCiphertext!,
    })
    .catch(rethrowAccountsFailure);
  const now = Date.now();
  const change = { id: connection.id, expectedVersion: connection.version, now };
  if (!(await connections.activate({ ...change, clientId }))) {
    throw await changedMeanwhileError(connections, connection.id, {
      status: "ACTIVE",
      expectedVersion: connection.version,
      clientId,
    });
  }
  return {
    view: describeAccountsConnectionForAdmin(
      {
        ...connection,
        status: "ACTIVE",
        clientId,
        version: connection.version + 1,
        updatedAt: now,
      },
      appOrigin,
    ),
    previousStatus: connection.status,
  };
}

/**
 * 取り下げていない接続先を取り下げ、その接続先のユーザー連携を削除する。
 */
async function withdraw(
  { connections }: AccountsConnectionManagementDependencies,
  connection: StoredAccountsConnection,
  appOrigin: string,
): Promise<AccountsConnectionUpdateResult> {
  const now = Date.now();
  const releasedLinkCount = await connections.withdraw({
    id: connection.id,
    expectedVersion: connection.version,
    now,
  });
  if (releasedLinkCount === null) {
    throw await changedMeanwhileError(connections, connection.id, {
      status: "WITHDRAWN",
      expectedVersion: connection.version,
    });
  }
  return {
    view: describeAccountsConnectionForAdmin(
      { ...connection, status: "WITHDRAWN", version: connection.version + 1, updatedAt: now },
      appOrigin,
    ),
    previousStatus: connection.status,
    releasedLinkCount,
  };
}

/**
 * 変更できない接続先なら、存在・状態・`version`の順に検査した失敗で止める。
 */
function throwIfUnchangeable(
  connection: StoredAccountsConnection | null,
  change: AccountsConnectionStatusChange,
): asserts connection is StoredAccountsConnection {
  const failure = findChangeFailure(connection, change);
  if (failure !== null) throw new UsecaseError(failure);
}

/**
 * 検査の後に別の要求が接続先を変えた場合の失敗を、読み直した接続先から作る。
 * 読み直した接続先が変更できる状態なら、`version`の競合とする。
 */
async function changedMeanwhileError(
  connections: AccountsConnectionManagementDependencies["connections"],
  id: string,
  change: AccountsConnectionStatusChange,
): Promise<UsecaseError> {
  return new UsecaseError(
    findChangeFailure(await connections.find(id), change) ?? "VERSION_CONFLICT",
  );
}

/**
 * 接続先の変更の失敗を、存在・状態・`version`の順に検査する。
 * 失敗しなければ`null`を返す。
 */
function findChangeFailure(
  connection: StoredAccountsConnection | null,
  change: AccountsConnectionStatusChange,
): UsecaseErrorCode | null {
  if (connection === null) return "ACCOUNTS_CONNECTION_NOT_FOUND";
  if (change.status === "ACTIVE" && connection.status !== "PENDING_CLIENT_REGISTRATION") {
    return "ACCOUNTS_CONNECTION_NOT_PENDING";
  }
  if (change.status === "WITHDRAWN" && connection.status === "WITHDRAWN") {
    return "ACCOUNTS_CONNECTION_WITHDRAWN";
  }
  return connection.version === change.expectedVersion ? null : "VERSION_CONFLICT";
}
