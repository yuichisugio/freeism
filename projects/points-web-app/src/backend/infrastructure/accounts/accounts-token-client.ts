import {
  clientCredentialsGrantRequest,
  type DPoPHandle,
  modifyAssertion,
  OperationProcessingError,
  PrivateKeyJwt,
  processClientCredentialsResponse,
  ResponseBodyError,
  WWWAuthenticateChallengeError,
} from "oauth4webapi";

import { AccountsDependencyError } from "../../usecases/ports/accounts-gateway";
import { discoverAuthorizationServer } from "./accounts-discovery";
import { withDpopNonceRetry } from "./accounts-dpop";
import {
  type AccountsEndpoint,
  accountsRequestOptions,
  assertAccountsAvailable,
  resourceIdentifierOf,
} from "./accounts-http";
import type { AccountsKeyPair } from "./accounts-key-vault";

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
 * Client Credentialsのトークン要求に使う、接続先・Client ID・鍵。
 * `dpop`は、照合APIの要求にも同じhandleを使う。
 */
export interface AccountsTokenRequest {
  endpoint: AccountsEndpoint;
  clientId: string;
  signingKey: AccountsKeyPair;
  dpop: DPoPHandle;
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
  const clientAuthentication = PrivateKeyJwt(
    { key: signingKey.privateKey, kid: signingKey.kid },
    {
      [modifyAssertion]: (header, payload) => {
        header.alg = "EdDSA";
        payload.aud = authorizationServer.token_endpoint;
      },
    },
  );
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
