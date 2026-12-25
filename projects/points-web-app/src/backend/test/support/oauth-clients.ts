import { env, exports } from "cloudflare:workers";
import { http } from "msw";
import {
  allowInsecureRequests,
  authorizationCodeGrantRequest,
  type AuthorizationServer,
  calculatePKCECodeChallenge,
  type Client,
  type ClientAuth,
  DPoP,
  type DPoPHandle,
  discoveryRequest,
  generateRandomCodeVerifier,
  generateRandomNonce,
  generateRandomState,
  modifyAssertion,
  PrivateKeyJwt,
  processAuthorizationCodeResponse,
  processDiscoveryResponse,
  refreshTokenGrantRequest,
  type TokenEndpointResponse,
  validateAuthResponse,
} from "oauth4webapi";

import { decodeBase64Url } from "../../infrastructure/accounts/base64url";
import { pointsApiResource } from "../../infrastructure/auth/oauth-provider-options";
import { createDpopTestProof, generateDpopTestKey } from "./dpop";
import { signInAsNewUser } from "./oauth-login";
import { outboundNetwork } from "./outbound-network";
import { APP_ORIGIN, TestBrowser } from "./test-browser";

/**
 * テストのOAuthクライアントのredirect URI。
 */
export const TEST_REDIRECT_URI = "https://client.example.com/callback";

/**
 * Points APIの資源の識別子。
 */
export const POINTS_API_RESOURCE = pointsApiResource(APP_ORIGIN);

/**
 * クライアントがインラインJWKSで登録する、Ed25519の公開鍵。
 * 標準の登録APIのJWKの型（文字列のキーの記録）へ渡せるよう、interfaceでなく型の別名にする。
 */
export type ClientPublicJwk = {
  kty: string;
  crv: string;
  x: string;
  kid: string;
  alg: "EdDSA";
  use: "sig";
};

/**
 * `private_key_jwt`のclient assertionに署名する、クライアントの鍵。
 */
export interface ClientSigningKey {
  privateKey: CryptoKey;
  publicJwk: ClientPublicJwk;
}

/**
 * Pointsへ登録したテストのOAuthクライアント。
 * 認可サーバーのメタデータ、`private_key_jwt`の鍵、DPoPの鍵を持つ。
 */
export interface OAuthTestClient {
  clientId: string;
  authorizationServer: AuthorizationServer;
  metadata: Client;
  signingKey: ClientSigningKey;
  clientAuth: ClientAuth;
  dpopKey: CryptoKeyPair;
  dpop: DPoPHandle;
}

/**
 * 認可要求で送った値と、本人の操作の後に戻ったcallbackのURL。
 */
export interface TestAuthorization {
  callback: URL;
  redirectUri: string;
  state: string;
  nonce: string;
  codeVerifier: string;
}

/**
 * 認可要求の値。
 * `resource`は既定でPoints APIの資源とし、`null`なら送らない。
 * `redirectUri`は既定でテストのredirect URIとする。
 * `prompt`は、指定したときだけ送る。
 */
export interface TestAuthorizationRequest {
  scope: string;
  resource?: string | null;
  redirectUri?: string;
  prompt?: string;
}

/**
 * JWTのheaderとpayload。
 */
export interface DecodedJwt {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
}

/**
 * ログインした本人が登録したクライアントと、そのクライアントへ認可したTokenで要求するブラウザ。
 */
export interface DpopAccess {
  browser: TestBrowser;
  userId: string;
  client: OAuthTestClient;
  tokens: TokenEndpointResponse;
  api: DpopTestBrowser;
}

let ipAddressCount = 0;
let dpopBrowserCount = 0;

/**
 * DPoPに結び付いたAccess Tokenを付けて、Points独自APIへ要求を送るブラウザ。
 * Cookieを持たず、要求ごとにそのメソッドとURLへのDPoP proofを、クライアントのDPoPの鍵で作る。
 */
export class DpopTestBrowser extends TestBrowser {
  constructor(
    readonly client: OAuthTestClient,
    readonly accessToken: string,
  ) {
    dpopBrowserCount += 1;
    super(`192.0.2.${dpopBrowserCount % 250}`);
  }

  override async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const url = new URL(path, APP_ORIGIN);
    const headers = new Headers(init.headers);
    headers.set("authorization", `DPoP ${this.accessToken}`);
    headers.set(
      "dpop",
      await createDpopTestProof(this.client.dpopKey, {
        method: init.method ?? "GET",
        url: `${url.origin}${url.pathname}`,
        accessToken: this.accessToken,
      }),
    );
    return super.fetch(path, { ...init, headers });
  }
}

/**
 * Pointsのoriginへの通信を、テスト用の入口のWorkerへ回す。
 * oauth4webapiによるクライアントの要求と、Workerが自分の`/api/auth/jwks`を取りに行く要求の両方に使う。
 * Better Authの回数制限は接続元IPごとに数えるため、要求ごとに別の接続元IPを付ける。
 */
export function routeAppOriginToWorker(): void {
  outboundNetwork.use(
    http.all(`${APP_ORIGIN}/*`, async ({ request }) => {
      ipAddressCount += 1;
      const headers = new Headers(request.headers);
      headers.set("cf-connecting-ip", `198.51.100.${ipAddressCount % 250}`);
      const hasBody = request.method !== "GET" && request.method !== "HEAD";
      return exports.default.fetch(
        new Request(request.url, {
          method: request.method,
          headers,
          body: hasBody ? await request.arrayBuffer() : null,
          redirect: "manual",
        }),
      );
    }),
  );
}

/**
 * Ed25519の`private_key_jwt`の鍵を作る。
 */
export async function generateClientSigningKey(): Promise<ClientSigningKey> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const { kty = "", crv = "", x = "" } = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    privateKey: pair.privateKey,
    publicJwk: { kty, crv, x, kid: crypto.randomUUID(), alg: "EdDSA", use: "sig" },
  };
}

/**
 * 登録の本文で、テストが指定できる項目。
 * 指定しない項目は、テスト用のアプリ名とredirect URIにする。
 */
export interface TestClientRegistration {
  name?: string;
  uri?: string;
  description?: string;
  redirectUris?: string[];
}

/**
 * ログインした本人のCookieセッションで、Pointsの`POST /api/v1/oauth-clients`へ`private_key_jwt`の公開鍵を付けてクライアントを登録する。
 * 認可サーバーのメタデータは、Pointsのoriginのdiscoveryから読む。
 * Pointsのoriginへの通信は、テスト用の入口のWorkerへ回す。
 */
export async function registerOAuthClient(
  owner: TestBrowser,
  registration: TestClientRegistration = {},
): Promise<OAuthTestClient> {
  const signingKey = await generateClientSigningKey();
  const response = await owner.postJson("/api/v1/oauth-clients", {
    name: "テスト用アプリ",
    redirectUris: [TEST_REDIRECT_URI],
    ...registration,
    jwks: { keys: [signingKey.publicJwk] },
  });
  if (response.status !== 201) throw new Error(`登録が失敗しました: ${response.status}`);
  const { data } = await response.json<{ data: { clientId: string } }>();
  return toOAuthTestClient(data.clientId, signingKey);
}

/**
 * 登録済みのClient IDと`private_key_jwt`の鍵から、認可とToken取得に使うテストのクライアントを作る。
 * DPoPの鍵は新しく作る。
 */
async function toOAuthTestClient(
  clientId: string,
  signingKey: ClientSigningKey,
): Promise<OAuthTestClient> {
  routeAppOriginToWorker();
  const authorizationServer = await discoverAuthorizationServer();
  const metadata: Client = { client_id: clientId, id_token_signed_response_alg: "EdDSA" };
  const dpopKey = await generateDpopTestKey();
  return {
    clientId,
    authorizationServer,
    metadata,
    signingKey,
    clientAuth: clientAuthOf(signingKey),
    dpopKey,
    dpop: dpopHandleOf(metadata, dpopKey),
  };
}

/**
 * OAuthクライアントを、標準の処理を通さずにD1へ入れ、そのClient IDを返す。
 * Organizationと、指定した利用者の管理者所属も作る。
 * 一覧の並びと件数の上限の条件を、登録を繰り返さずに用意するために使う。
 * 標準の処理と同じく、配列とmetadataの列は、JSONの文字列をさらにJSONの文字列にして保存する。
 */
export async function insertOAuthClient({
  clientId = `client_${crypto.randomUUID()}`,
  adminUserIds,
  name = "テスト用アプリ",
  createdAt = Date.now(),
}: {
  clientId?: string;
  adminUserIds: readonly string[];
  name?: string;
  createdAt?: number;
}): Promise<string> {
  const organizationId = crypto.randomUUID();
  const { publicJwk } = await generateClientSigningKey();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO organization (id, name, slug, created_at) VALUES (?1, 'oauth-client', 'oauth-client-' || ?1, ?2)",
    ).bind(organizationId, createdAt),
    ...adminUserIds.map((userId) =>
      env.DB.prepare(
        "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'oauthClientAdmin', ?)",
      ).bind(crypto.randomUUID(), organizationId, userId, createdAt),
    ),
    env.DB.prepare(
      `INSERT INTO oauth_client (id, client_id, disabled, client_credentials_scopes, created_at, updated_at, name, redirect_uris,
        token_endpoint_auth_method, application_type, jwks, grant_types, response_types, dpop_bound_access_tokens, reference_id, metadata)
      VALUES (?1, ?2, 0, '"[]"', ?3, ?3, ?4, ?5, 'private_key_jwt', 'web', ?6, ?7, ?8, 1, ?9, ?10)`,
    ).bind(
      crypto.randomUUID(),
      clientId,
      createdAt,
      name,
      JSON.stringify(JSON.stringify([TEST_REDIRECT_URI])),
      JSON.stringify({ keys: [publicJwk] }),
      JSON.stringify(JSON.stringify(["authorization_code"])),
      JSON.stringify(JSON.stringify(["code"])),
      organizationId,
      JSON.stringify(JSON.stringify({ description: null })),
    ),
  ]);
  return clientId;
}

/**
 * 利用者のクライアントへの同意（scopeは`openid`）を、標準の処理を通さずにD1へ入れる。
 * Tokenを持たない同意として、受信者や出力の条件を用意するために使う。
 * 標準の処理と同じく、scopeの配列は、JSONの文字列をさらにJSONの文字列にして保存する。
 */
export async function insertOAuthConsent(clientId: string, userId: string): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO oauth_consent (id, client_id, user_id, scopes, created_at, updated_at)
    VALUES (?, ?, ?, ?, 0, 0)`,
  )
    .bind(crypto.randomUUID(), clientId, userId, JSON.stringify(JSON.stringify(["openid"])))
    .run();
}

/**
 * `private_key_jwt`のクライアント認証を作る。
 * oauth4webapiはEd25519鍵の`alg`を`Ed25519`にするため、Pointsが受け付ける`EdDSA`に置き換える。
 * `audience`を指定しなければ、client assertionの`aud`はissuerとする。
 */
export function clientAuthOf(signingKey: ClientSigningKey, audience?: string): ClientAuth {
  return PrivateKeyJwt(
    { key: signingKey.privateKey, kid: signingKey.publicJwk.kid },
    {
      [modifyAssertion]: (header, payload) => {
        header.alg = "EdDSA";
        if (audience !== undefined) payload.aud = audience;
      },
    },
  );
}

/**
 * DPoP proofを作るhandleを作る。
 * client assertionと同じく、`alg`を`EdDSA`に置き換える。
 */
function dpopHandleOf(metadata: Client, dpopKey: CryptoKeyPair): DPoPHandle {
  return DPoP(metadata, dpopKey, {
    [modifyAssertion]: (header) => {
      header.alg = "EdDSA";
    },
  });
}

/**
 * ブラウザの本人として、PKCE S256・state・nonceを付けて認可を要求する。
 * 同意画面へ移されたら、画面と同じく表示前の確認を通してから同意し、callbackへ戻るURLを返す。
 */
export async function authorizeClient(
  browser: TestBrowser,
  client: OAuthTestClient,
  request: TestAuthorizationRequest,
): Promise<TestAuthorization> {
  const { response, ...values } = await requestAuthorization(browser, client, request);
  if (response.status !== 302) throw new Error(`認可要求が失敗しました: ${response.status}`);
  const location = new URL(response.headers.get("location") ?? "", APP_ORIGIN);
  if (location.origin !== APP_ORIGIN) return { callback: location, ...values };
  const oauthQuery = location.search.slice(1);
  const preview = await previewOAuthConsent(browser, oauthQuery);
  if (!preview.ok) throw new Error(`同意画面の確認が失敗しました: ${preview.status}`);
  const consent = await browser.postJson("/api/auth/oauth2/consent", {
    accept: true,
    oauth_query: oauthQuery,
  });
  if (!consent.ok) throw new Error(`同意が失敗しました: ${consent.status}`);
  const { url } = await consent.json<{ url: string }>();
  return { callback: new URL(url), ...values };
}

/**
 * 同意画面の表示前の確認を、署名付きのクエリで要求する。
 */
export function previewOAuthConsent(browser: TestBrowser, oauthQuery: string): Promise<Response> {
  return browser.fetch("/api/v1/me/oauth-consent/preview", {
    method: "QUERY",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ oauthQuery }),
  });
}

/**
 * ブラウザの本人として認可を要求し、Pointsの応答と送った値を返す。
 */
export async function requestAuthorization(
  browser: TestBrowser,
  client: OAuthTestClient,
  {
    scope,
    resource = POINTS_API_RESOURCE,
    redirectUri = TEST_REDIRECT_URI,
    prompt,
  }: TestAuthorizationRequest,
): Promise<{ response: Response } & Omit<TestAuthorization, "callback">> {
  const state = generateRandomState();
  const nonce = generateRandomNonce();
  const codeVerifier = generateRandomCodeVerifier();
  const url = new URL(client.authorizationServer.authorization_endpoint ?? "");
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: client.clientId,
    redirect_uri: redirectUri,
    scope,
    state,
    nonce,
    code_challenge: await calculatePKCECodeChallenge(codeVerifier),
    code_challenge_method: "S256",
    ...(resource === null ? {} : { resource }),
    ...(prompt === undefined ? {} : { prompt }),
  }).toString();
  const response = await browser.fetch(`${url.pathname}${url.search}`);
  return { response, redirectUri, state, nonce, codeVerifier };
}

/**
 * 認可コードを、PKCE・`private_key_jwt`・DPoPでTokenへ交換する要求を送り、Pointsの応答を返す。
 * `resource`は既定でPoints APIの資源とし、`null`なら送らない。
 * `dpop`を`false`にすると、DPoP proofを付けない。
 */
export async function requestTokenWithCode(
  client: OAuthTestClient,
  authorization: TestAuthorization,
  resource: string | null = POINTS_API_RESOURCE,
  { dpop = true }: { dpop?: boolean } = {},
): Promise<Response> {
  const callbackParameters = validateAuthResponse(
    client.authorizationServer,
    client.metadata,
    authorization.callback,
    authorization.state,
  );
  return authorizationCodeGrantRequest(
    client.authorizationServer,
    client.metadata,
    client.clientAuth,
    callbackParameters,
    authorization.redirectUri,
    authorization.codeVerifier,
    {
      ...(dpop ? { DPoP: client.dpop } : {}),
      additionalParameters: resource === null ? {} : { resource },
      [allowInsecureRequests]: true,
    },
  );
}

/**
 * ブラウザの本人として認可・同意し、認可コードを交換したTokenの応答を返す。
 * `resource`は既定でPoints APIの資源とし、`null`なら送らない（Access Tokenは不透明な値になる）。
 */
export async function obtainTokens(
  browser: TestBrowser,
  client: OAuthTestClient,
  scope: string,
  resource: string | null = POINTS_API_RESOURCE,
): Promise<TokenEndpointResponse> {
  const authorization = await authorizeClient(browser, client, { scope, resource });
  const response = await requestTokenWithCode(client, authorization, resource);
  return processAuthorizationCodeResponse(client.authorizationServer, client.metadata, response, {
    expectedNonce: authorization.nonce,
    requireIdToken: scope.split(" ").includes("openid"),
  });
}

/**
 * Refresh Tokenで、同じDPoPの鍵とPoints APIの資源を付けてTokenを更新する要求を送り、Pointsの応答を返す。
 */
export function requestTokenWithRefresh(
  client: OAuthTestClient,
  refreshToken: string,
): Promise<Response> {
  return refreshTokenGrantRequest(
    client.authorizationServer,
    client.metadata,
    client.clientAuth,
    refreshToken,
    {
      DPoP: client.dpop,
      additionalParameters: { resource: POINTS_API_RESOURCE },
      [allowInsecureRequests]: true,
    },
  );
}

/**
 * ログインした本人（指定しなければ新しい本人）がクライアントを登録し、指定したscopeで認可したAccess Tokenで要求するブラウザを用意する。
 */
export async function authorizeDpopAccess(
  scope: string,
  owner?: { browser: TestBrowser; userId: string },
): Promise<DpopAccess> {
  const { browser, userId } = owner ?? (await signInAsNewUser());
  const client = await registerOAuthClient(browser);
  const tokens = await obtainTokens(browser, client, scope);
  return { browser, userId, client, tokens, api: new DpopTestBrowser(client, tokens.access_token) };
}

/**
 * 指定した鍵で署名したclient assertion（`aud`はこの経路のURL）と新しいJWKSを、標準の`rotate-keys`へ送る。
 * 拒否される公開鍵も送れるよう、JWKは文字列のキーの記録で受け取る。
 */
export async function rotateClientKeys(
  client: OAuthTestClient,
  signingKey: ClientSigningKey,
  keys: Record<string, unknown>[],
): Promise<Response> {
  const endpoint = `${APP_ORIGIN}/api/auth/oauth2/client/rotate-keys`;
  const body = new URLSearchParams();
  await clientAuthOf(signingKey, endpoint)(
    client.authorizationServer,
    client.metadata,
    body,
    new Headers(),
  );
  return fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_assertion: body.get("client_assertion"),
      client_assertion_type: body.get("client_assertion_type"),
      jwks: { keys },
    }),
  });
}

/**
 * 本人のセッションで標準の同意の一覧を読み、クライアントへの同意のIDを返す。
 */
export async function consentIdOf(browser: TestBrowser, clientId: string): Promise<string> {
  const response = await browser.fetch("/api/auth/oauth2/get-consents");
  const consents = await response.json<{ id: string; clientId: string }[]>();
  const consent = consents.find((item) => item.clientId === clientId);
  if (consent === undefined) throw new Error("同意がありません");
  return consent.id;
}

/**
 * JWTのheaderとpayloadを、署名を検証せずに読む。
 */
export function decodeJwt(token: string): DecodedJwt {
  const [header = "", payload = ""] = token.split(".");
  const decode = (part: string) =>
    JSON.parse(new TextDecoder().decode(decodeBase64Url(part))) as Record<string, unknown>;
  return { header: decode(header), payload: decode(payload) };
}

// --------------------------------------------------

/**
 * Pointsのoriginのdiscoveryから、認可サーバーのメタデータを読む。
 * issuerがPointsのoriginと一致することは、oauth4webapiが確かめる。
 */
async function discoverAuthorizationServer(): Promise<AuthorizationServer> {
  const issuer = new URL(APP_ORIGIN);
  const response = await discoveryRequest(issuer, {
    algorithm: "oidc",
    [allowInsecureRequests]: true,
  });
  return processDiscoveryResponse(issuer, response);
}
