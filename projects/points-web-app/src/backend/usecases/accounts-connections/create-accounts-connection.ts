import { parseAccountsOrigin } from "../../domain/accounts-connections/accounts-origin";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import type {
  AccountsConnectionRepository,
  NewAccountsConnection,
} from "../ports/accounts-connection-repository";
import type { AccountsGateway } from "../ports/accounts-gateway";
import type { AuditContext, LogWriter } from "../ports/log-writer";
import type { UserRepository } from "../ports/user-repository";
import { runAudited } from "../run-audited";
import { UsecaseError } from "../usecase-error";
import {
  type AdminAccountsConnectionView,
  describeAccountsConnectionForAdmin,
  requireAppAdmin,
} from "./accounts-connection-view";
import { rethrowAccountsFailure } from "./accounts-dependency-failure";

/**
 * 接続先を作成する操作が使う実装。
 */
export interface AccountsConnectionManagementDependencies {
  connections: AccountsConnectionRepository;
  users: Pick<UserRepository, "isAppAdmin">;
  gateway: AccountsGateway;
  logWriter: LogWriter;
}

/**
 * 接続先の作成の入力。
 * `allowLoopbackHttp`は、ローカル（`APP_ENV=local`）でloopbackのHTTPのoriginを受け付けるかとする。
 * `appOrigin`は、登録用の情報に使うPointsのoriginとする。
 */
export interface AccountsConnectionCreation {
  actorId: string;
  origin: string;
  displayName: string;
  allowLoopbackHttp: boolean;
  appOrigin: string;
  audit: AuditContext;
}

/**
 * `appAdmin`が、接続先を登録待ちで作成する。
 * originの入力、権限、取り下げていない接続先の重複、メタデータの順に検査し、署名用とDPoP用の鍵を作って保存する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1adminaccounts-connections
 * @see ../../http/routes/accounts-connection-routes.worker.test.ts
 */
export function createAccountsConnection(
  { connections, users, gateway, logWriter }: AccountsConnectionManagementDependencies,
  {
    actorId,
    origin: originInput,
    displayName,
    allowLoopbackHttp,
    appOrigin,
    audit,
  }: AccountsConnectionCreation,
): Promise<AdminAccountsConnectionView> {
  return runAudited(
    logWriter,
    { ...audit, operation: "createAccountsConnection", resourceType: "ACCOUNTS_CONNECTION" },
    async () => {
      const origin = parseAccountsOrigin(originInput, { allowLoopbackHttp });
      if (origin === null) {
        throw new UsecaseError("VALIDATION_FAILED", {
          errors: [
            {
              field: "origin",
              code: "ACCOUNTS_CONNECTION_ORIGIN_INVALID",
              message: "Enter an HTTPS origin without a path, query, fragment, or user info.",
            },
          ],
        });
      }
      await requireAppAdmin(users, actorId);
      if ((await connections.findOpenByOrigin(origin)) !== null) {
        throw new UsecaseError("ACCOUNTS_CONNECTION_ORIGIN_DUPLICATED");
      }
      await gateway.verifyDiscovery(origin).catch(rethrowAccountsFailure);
      const id = createPrefixedId("acon");
      const keys = await gateway.createConnectionKeys(id);
      const now = Date.now();
      const connection: NewAccountsConnection = {
        id,
        origin,
        displayName,
        clientId: null,
        status: "PENDING_CLIENT_REGISTRATION",
        version: 1,
        createdAt: now,
        updatedAt: now,
        ...keys,
      };
      if ((await connections.create(connection)) === "ORIGIN_DUPLICATED") {
        throw new UsecaseError("ACCOUNTS_CONNECTION_ORIGIN_DUPLICATED");
      }
      return describeAccountsConnectionForAdmin(connection, appOrigin);
    },
    () => ({ nextStatus: "PENDING_CLIENT_REGISTRATION" }),
  );
}
