import type { OAuth2Tokens } from "better-auth/oauth2";
import {
  authorizationCodeGrantRequest,
  processGenericTokenEndpointResponse,
  skipStateCheck,
  validateAuthResponse,
} from "oauth4webapi";

import { discoverAuthorizationServer } from "./accounts-discovery";
import { withDpopNonceRetry } from "./accounts-dpop";
import { accountsRequestOptions, assertAccountsAvailable } from "./accounts-http";
import { type AccountsTokenRequest, clientAuthenticationOf } from "./accounts-token-client";

/**
 * Better AuthのcallbackがGeneric OAuthの`getToken`へ渡す、認可応答とPKCEの値。
 */
export interface AccountsAuthorizationCode {
  code: string;
  codeVerifier?: string | undefined;
  redirectURI: string;
}

/**
 * 認可コードを、Accountsのtoken endpointでDPoPに結び付いたトークンとID Tokenへ交換する。
 * `private_key_jwt`のclient assertionとDPoP proofを付け、`DPoP-Nonce`を求められたら1回だけ送り直す。
 * callbackの`state`と、付いていれば`iss`はBetter Authが確かめ、ID Tokenの署名・`nonce`はBetter Authが`getUserInfo`の前に検証する。
 * DPoPに結び付いていないトークンや、ID Tokenのない応答は例外にし、Better Authの`invalid_code`で連携を止める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 * @see ../auth/accounts-linking.worker.test.ts
 */
export async function exchangeAccountsAuthorizationCode(
  { endpoint, clientId, signingKey, dpop }: AccountsTokenRequest,
  { code, codeVerifier, redirectURI }: AccountsAuthorizationCode,
): Promise<OAuth2Tokens> {
  if (codeVerifier === undefined) throw new Error("The PKCE code verifier is missing.");
  const authorizationServer = await discoverAuthorizationServer(endpoint);
  const client = { client_id: clientId };
  // oauth4webapiの交換は検査済みの認可応答を求めるため、Better Authが確かめた値で作る。
  const callbackParameters = validateAuthResponse(
    authorizationServer,
    client,
    new URLSearchParams({ code, iss: authorizationServer.issuer }),
    skipStateCheck,
  );
  const tokenResponse = await withDpopNonceRetry(async () => {
    const response = await authorizationCodeGrantRequest(
      authorizationServer,
      client,
      clientAuthenticationOf(signingKey, authorizationServer),
      callbackParameters,
      redirectURI,
      codeVerifier,
      { ...accountsRequestOptions(endpoint), DPoP: dpop },
    );
    // nonceの照合はBetter Authが行うため、nonceを求めない汎用の処理で応答を読む。
    return processGenericTokenEndpointResponse(
      authorizationServer,
      client,
      assertAccountsAvailable(response),
    );
  });
  if (tokenResponse.token_type !== "dpop" || typeof tokenResponse.id_token !== "string") {
    throw new Error("Accounts must return a DPoP-bound token with an ID Token.");
  }
  return {
    tokenType: tokenResponse.token_type,
    accessToken: tokenResponse.access_token,
    idToken: tokenResponse.id_token,
  };
}
