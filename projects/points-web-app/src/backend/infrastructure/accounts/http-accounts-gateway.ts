import {
  AccountsDependencyError,
  type AccountsConnectionSecret,
  type AccountsGateway,
  type AccountsSession,
} from "../../usecases/ports/accounts-gateway";
import type { AuditContext, LogWriter } from "../../usecases/ports/log-writer";
import { verifyAccountsMetadata } from "./accounts-discovery";
import { createAccountsDpop } from "./accounts-dpop";
import { listAccountsExternalAccounts } from "./accounts-external-accounts-client";
import {
  ACCOUNTS_REQUEST_TIMEOUT_MS,
  type AccountsEndpoint,
  type AccountsResourceRequest,
} from "./accounts-http";
import { resolveAccountsIdentifiers } from "./accounts-identity-client";
import {
  createAccountsConnectionKeys,
  importAccountsKeyEncryptionKey,
  openAccountsConnectionKey,
} from "./accounts-key-vault";
import { requestAccountsAccessToken } from "./accounts-token-client";

/**
 * Accountsとのやり取りの失敗を書く構造化ログと、その要求の実行環境・通信ID。
 */
export interface AccountsFailureLogging {
  logWriter: LogWriter;
  logContext: AuditContext;
}

/**
 * 構造化ログの`operation`に書く、Accountsとのやり取りの種類。
 */
type AccountsOperation =
  | "verifyAccountsDiscovery"
  | "verifyAccountsClient"
  | "resolveAccountsIdentities"
  | "listAccountsExternalAccounts";

/**
 * このisolateで読み込んだ暗号化鍵。
 * 同じsecretの間は、要求ごとに読み込み直さない。
 */
let cachedKeyEncryptionKey: { secret: string; key: Promise<CryptoKey> } | undefined;

/**
 * HTTPで接続先Accountsとやり取りする`AccountsGateway`を作る。
 * 失敗は、識別子・originを含めずに`ACCOUNTS_REQUEST_FAILED`として構造化ログへ書いてから投げる。
 * `requestTimeoutMs`は、1回の要求の上限時間とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携情報の更新と公開
 * @see ./http-accounts-gateway.worker.test.ts
 */
export function createHttpAccountsGateway(
  env: Pick<Env, "ACCOUNTS_KEY_ENCRYPTION_KEY">,
  logging: AccountsFailureLogging,
  { requestTimeoutMs = ACCOUNTS_REQUEST_TIMEOUT_MS }: { requestTimeoutMs?: number } = {},
): AccountsGateway {
  const endpointOf = (origin: string): AccountsEndpoint => ({
    origin,
    timeoutMs: requestTimeoutMs,
  });
  const keyEncryptionKey = () => keyEncryptionKeyOf(env.ACCOUNTS_KEY_ENCRYPTION_KEY);
  const authorize = async (connection: AccountsConnectionSecret) =>
    authorizeAccountsConnection(
      await keyEncryptionKey(),
      endpointOf(connection.origin),
      connection,
    );

  return {
    verifyDiscovery: (origin) =>
      reportFailure(logging, "verifyAccountsDiscovery", () =>
        verifyAccountsMetadata(endpointOf(origin)),
      ),

    createConnectionKeys: async (connectionId) =>
      createAccountsConnectionKeys(await keyEncryptionKey(), connectionId),

    verifyClient: (connection) =>
      reportFailure(logging, "verifyAccountsClient", async () => {
        await authorize(connection).catch((error: unknown) => {
          if (error instanceof AccountsDependencyError && error.reason === "CLIENT_UNAUTHORIZED") {
            throw new AccountsDependencyError("CLIENT_REJECTED", null, { cause: error });
          }
          throw error;
        });
      }),

    openSession: (connection): AccountsSession => {
      let request: Promise<AccountsResourceRequest> | undefined;
      // 照合・一覧取得の途中のメタデータの誤りは、接続先の設定ではなく応答の誤りとして扱う。
      const requestOf = () =>
        (request ??= authorize(connection).catch((error: unknown) => {
          if (error instanceof AccountsDependencyError && error.reason === "DISCOVERY_INVALID") {
            throw new AccountsDependencyError("INVALID_RESPONSE", null, { cause: error });
          }
          throw error;
        }));
      return {
        resolve: (identifiers) =>
          reportFailure(logging, "resolveAccountsIdentities", async () =>
            resolveAccountsIdentifiers(await requestOf(), identifiers),
          ),
        listExternalAccounts: (accountsUserId) =>
          reportFailure(logging, "listAccountsExternalAccounts", async () =>
            listAccountsExternalAccounts(await requestOf(), accountsUserId),
          ),
      };
    },
  };
}

// --------------------------------------------------

/**
 * 接続先の鍵を復号し、Client CredentialsのAccess Tokenを取得する。
 * 資源APIの要求には、トークンの取得と同じDPoPのhandleを使い、受け取ったnonceを引き継ぐ。
 */
async function authorizeAccountsConnection(
  kek: CryptoKey,
  endpoint: AccountsEndpoint,
  connection: AccountsConnectionSecret,
): Promise<AccountsResourceRequest> {
  const [signingKey, dpopKey] = await Promise.all([
    openAccountsConnectionKey(kek, connection.id, "signing", {
      publicJwk: connection.signingPublicJwk,
      ciphertext: connection.signingPrivateKeyCiphertext,
    }),
    openAccountsConnectionKey(kek, connection.id, "dpop", {
      publicJwk: connection.dpopPublicJwk,
      ciphertext: connection.dpopPrivateKeyCiphertext,
    }),
  ]);
  const dpop = createAccountsDpop(dpopKey);
  const accessToken = await requestAccountsAccessToken({
    endpoint,
    clientId: connection.clientId,
    signingKey,
    dpop,
  });
  return { endpoint, accessToken, dpop };
}

/**
 * Accountsとのやり取りの失敗を構造化ログへ書いてから、そのまま投げる。
 * ログには、やり取りの種類と失敗の理由だけを書き、識別子・origin・トークンは書かない。
 */
async function reportFailure<T>(
  { logWriter, logContext }: AccountsFailureLogging,
  operation: AccountsOperation,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AccountsDependencyError) {
      logWriter.write({
        level: "warn",
        event: "ACCOUNTS_REQUEST_FAILED",
        ...logContext,
        operation,
        outcome: "FAILED",
        code: error.reason,
      });
    }
    throw error;
  }
}

/**
 * 暗号化鍵を、このisolateで1回だけ読み込む。
 */
function keyEncryptionKeyOf(secret: string): Promise<CryptoKey> {
  if (cachedKeyEncryptionKey?.secret !== secret) {
    cachedKeyEncryptionKey = { secret, key: importAccountsKeyEncryptionKey(secret) };
  }
  return cachedKeyEncryptionKey.key;
}
