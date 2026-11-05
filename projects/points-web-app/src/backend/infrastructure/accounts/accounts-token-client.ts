import {
  type AuthorizationServer,
  type ClientAuth,
  clientCredentialsGrantRequest,
  type DPoPHandle,
  modifyAssertion,
  OperationProcessingError,
  PrivateKeyJwt,
  processClientCredentialsResponse,
  ResponseBodyError,
  WWWAuthenticateChallengeError,
} from "oauth4webapi";

import {
  AccountsDependencyError,
  type AccountsConnectionSecret,
} from "../../usecases/ports/accounts-gateway";
import { discoverAuthorizationServer } from "./accounts-discovery";
import { createAccountsDpop, withDpopNonceRetry } from "./accounts-dpop";
import {
  type AccountsEndpoint,
  accountsRequestOptions,
  assertAccountsAvailable,
  resourceIdentifierOf,
} from "./accounts-http";
import { type AccountsKeyPair, openAccountsConnectionKey } from "./accounts-key-vault";

/**
 * Client Credentialsで要求するscope。
 */
const IDENTITIES_READ_SCOPE = "identities:read";

/**
 * Accountsがクライアントの認証を拒否したことを表す、token endpointのエラー。
 */
const CLIENT_REJECTION_ERRORS = new Set([
  "invalid_client",
  "unauthorized_client",
  "invalid_scope",
  "invalid_target",
]);

/**
 * token endpointへの要求に使う、接続先・Client ID・鍵。
 * Client Credentialsの`dpop`は、照合APIの要求にも同じhandleを使う。
 */
export interface AccountsTokenRequest {
  endpoint: AccountsEndpoint;
  clientId: string;
  signingKey: AccountsKeyPair;
  dpop: DPoPHandle;
}

/**
 * 接続先の署名用とDPoP用の鍵を復号し、token endpointへの要求に使う値をそろえる。
 * DPoPのhandleは、この呼び出しごとに新しく作る。
 */
export async function openAccountsTokenRequest(
  kek: CryptoKey,
  endpoint: AccountsEndpoint,
  connection: AccountsConnectionSecret,
): Promise<AccountsTokenRequest> {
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
  return {
    endpoint,
    clientId: connection.clientId,
    signingKey,
    dpop: createAccountsDpop(dpopKey),
  };
}

/**
 * `private_key_jwt`のクライアント認証を作る。
 * client assertionはEdDSAで署名し、`aud`をtoken endpointにする。
 */
export function clientAuthenticationOf(
  signingKey: AccountsKeyPair,
  authorizationServer: AuthorizationServer,
): ClientAuth {
  return PrivateKeyJwt(
    { key: signingKey.privateKey, kid: signingKey.kid },
    {
      [modifyAssertion]: (header, payload) => {
        header.alg = "EdDSA";
        payload.aud = authorizationServer.token_endpoint;
      },
    },
  );
}

/**
 * Client Credentialsで、照合API（`{origin}/api/v1`）用の`identities:read` Access Tokenを取得する。
 * `private_key_jwt`のclient assertion（`aud`はtoken endpoint）とDPoP proofを付けて送り、DPoPに結び付いたトークンだけを受け付ける。
 * Accountsがクライアントの認証を拒否したら`CLIENT_UNAUTHORIZED`で失敗する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 * @see ./http-accounts-gateway.worker.test.ts
 */
export async function requestAccountsAccessToken({
  endpoint,
  clientId,
  signingKey,
  dpop,
}: AccountsTokenRequest): Promise<string> {
  const authorizationServer = await discoverAuthorizationServer(endpoint);
  const client = { client_id: clientId };
  const clientAuthentication = clientAuthenticationOf(signingKey, authorizationServer);
  const parameters = {
    scope: IDENTITIES_READ_SCOPE,
    resource: resourceIdentifierOf(endpoint.origin),
  };
  const tokenResponse = await withDpopNonceRetry(async () => {
    const response = await clientCredentialsGrantRequest(
      authorizationServer,
      client,
      clientAuthentication,
      parameters,
      { ...accountsRequestOptions(endpoint), DPoP: dpop },
    );
    return processClientCredentialsResponse(
      authorizationServer,
      client,
      assertAccountsAvailable(response),
    );
  }).catch((error: unknown) => {
    throw toTokenFailure(error);
  });
  if (tokenResponse.token_type !== "dpop") throw new AccountsDependencyError("INVALID_RESPONSE");
  return tokenResponse.access_token;
}

// --------------------------------------------------

/**
 * token endpointの失敗を分類する。
 * 401とクライアントの拒否は`CLIENT_UNAUTHORIZED`、その他のOAuthのエラーは`UNAVAILABLE`、契約と合わない応答は`INVALID_RESPONSE`にする。
 */
function toTokenFailure(error: unknown): unknown {
  if (error instanceof ResponseBodyError || error instanceof WWWAuthenticateChallengeError) {
    const oauthError = error instanceof ResponseBodyError ? error.error : null;
    const isRejected =
      error.status === 401 || (oauthError !== null && CLIENT_REJECTION_ERRORS.has(oauthError));
    return new AccountsDependencyError(isRejected ? "CLIENT_UNAUTHORIZED" : "UNAVAILABLE", null, {
      cause: error,
    });
  }
  if (error instanceof OperationProcessingError) {
    return new AccountsDependencyError("INVALID_RESPONSE", null, { cause: error });
  }
  return error;
}
