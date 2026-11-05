import {
  discoveryRequest,
  processDiscoveryResponse,
  processResourceDiscoveryResponse,
  resourceDiscoveryRequest,
  type AuthorizationServer,
} from "oauth4webapi";
import * as v from "valibot";

import { AccountsDependencyError } from "../../usecases/ports/accounts-gateway";
import {
  type AccountsEndpoint,
  accountsRequestOptions,
  assertAccountsAvailable,
  resourceIdentifierOf,
} from "./accounts-http";

/**
 * 接続先のメタデータを取得し、Pointsが使う認証方式とAPIの機能に対応していることを確かめる。
 * - `openid-configuration`：`issuer`がoriginと一致し、`jwks_uri`があり、`private_key_jwt`・EdDSA・DPoP・PKCE S256・`openid`・`identities:read`・認可応答の`iss`に対応する。
 * - `oauth-protected-resource/api/v1`：照合APIの識別子・認可サーバー・`identities:read`・DPoPに結び付いたトークンの必須が合う。
 * 機能に対応していなければ`DISCOVERY_INVALID`で失敗する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 * @see ./http-accounts-gateway.worker.test.ts
 */
export async function verifyAccountsMetadata(endpoint: AccountsEndpoint): Promise<void> {
  const issuer = new URL(endpoint.origin);
  const resource = new URL(resourceIdentifierOf(endpoint.origin));
  const options = accountsRequestOptions(endpoint);
  await Promise.all([
    fetchMetadata(
      openIdConfigurationSchemaOf(endpoint.origin),
      () => discoveryRequest(issuer, options),
      (response) => processDiscoveryResponse(issuer, response),
    ),
    fetchMetadata(
      protectedResourceSchemaOf(endpoint.origin),
      () => resourceDiscoveryRequest(resource, options),
      (response) => processResourceDiscoveryResponse(resource, response),
    ),
  ]);
}

/**
 * Client Credentialsの要求先を知るため、`openid-configuration`を取得する。
 * `issuer`がoriginと一致し、token endpointがそのoriginにあることだけを確かめる。
 */
export async function discoverAuthorizationServer(
  endpoint: AccountsEndpoint,
): Promise<AuthorizationServer> {
  const issuer = new URL(endpoint.origin);
  return fetchMetadata(
    authorizationServerSchemaOf(endpoint.origin),
    () => discoveryRequest(issuer, accountsRequestOptions(endpoint)),
    (response) => processDiscoveryResponse(issuer, response),
  );
}

// --------------------------------------------------

/**
 * メタデータを取得し、oauth4webapiの検査とschemaの検査を通す。
 * 429・5xx・通信の失敗は一時的な失敗とし、それ以外の応答の誤りは`DISCOVERY_INVALID`にする。
 */
async function fetchMetadata<T>(
  schema: v.GenericSchema,
  send: () => Promise<Response>,
  process: (response: Response) => Promise<T>,
): Promise<T> {
  const response = assertAccountsAvailable(await send());
  const metadata = await process(response).catch((cause: unknown) => {
    throw new AccountsDependencyError("DISCOVERY_INVALID", null, { cause });
  });
  if (!v.is(schema, metadata)) throw new AccountsDependencyError("DISCOVERY_INVALID");
  return metadata;
}

/**
 * 値をすべて含む文字列の配列。
 */
function arrayIncluding(...values: string[]) {
  return v.pipe(
    v.array(v.string()),
    v.check((items) => values.every((value) => items.includes(value))),
  );
}

/**
 * 接続先のoriginにあるURL。
 * client assertionとDPoP proofを、別のoriginへ送らないようにする。
 */
function urlUnder(origin: string) {
  return v.pipe(
    v.string(),
    v.check((value) => URL.parse(value)?.origin === origin),
  );
}

/**
 * Client Credentialsに使う、認可サーバーのメタデータの項目。
 */
function authorizationServerSchemaOf(origin: string) {
  return v.object({ issuer: v.literal(origin), token_endpoint: urlUnder(origin) });
}

/**
 * Pointsが使う機能への対応を確かめる、OpenID Providerのメタデータの項目。
 */
function openIdConfigurationSchemaOf(origin: string) {
  return v.object({
    issuer: v.literal(origin),
    authorization_endpoint: urlUnder(origin),
    token_endpoint: urlUnder(origin),
    jwks_uri: urlUnder(origin),
    token_endpoint_auth_methods_supported: arrayIncluding("private_key_jwt"),
    token_endpoint_auth_signing_alg_values_supported: arrayIncluding("EdDSA"),
    dpop_signing_alg_values_supported: arrayIncluding("EdDSA"),
    code_challenge_methods_supported: arrayIncluding("S256"),
    scopes_supported: arrayIncluding("openid", "identities:read"),
    authorization_response_iss_parameter_supported: v.literal(true),
  });
}

/**
 * 照合APIの資源メタデータの項目。
 * `resource`の一致はoauth4webapiが確かめる。
 */
function protectedResourceSchemaOf(origin: string) {
  return v.object({
    authorization_servers: arrayIncluding(origin),
    scopes_supported: arrayIncluding("identities:read"),
    dpop_bound_access_tokens_required: v.literal(true),
  });
}
