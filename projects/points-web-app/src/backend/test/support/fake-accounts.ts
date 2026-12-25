import { HttpResponse, http } from "msw";

import { decodeBase64Url, encodeBase64Url } from "../../infrastructure/accounts/base64url";
import type { AccountsPublicJwk } from "../../usecases/ports/accounts-gateway";
import { outboundNetwork } from "./outbound-network";

/**
 * 照合の1件の結果。
 * `index`・`identifier`・`errors`は、テスト用のAccountsが補う。
 */
export type FakeResolveResult =
  | { status: "matched"; accountsUserId: string }
  | { status: "no_match" }
  | { status: "invalid_input" };

/**
 * 認可画面での本人の操作の結果。
 * `sub`のAccountsユーザーで同意するか、`error`で拒否する。
 * 同意では、callbackの`iss`とID Tokenの値を壊して、Pointsの検証を確かめられる。
 */
export type FakeAuthorization =
  | {
      sub: string;
      /** callbackの`iss`。既定はAccountsのorigin。 */
      callbackIss?: string;
      /** ID Tokenの`aud`・`nonce`を置き換え、`unknownKey`ならJWKSにない鍵で署名する。 */
      idToken?: { aud?: string; nonce?: string; unknownKey?: boolean };
    }
  | { error: string };

/**
 * テスト用のAccounts。
 * 要求の記録と、クライアントの登録・照合の結果・DPoPのnonceの指定を持つ。
 */
export interface FakeAccounts {
  origin: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  resolveEndpoint: string;
  externalAccountsEndpoint: string;
  /** token endpointが受け取った要求の数。 */
  readonly tokenRequestCount: number;
  /** 認可画面が受け付けた認可要求のクエリ。 */
  readonly authorizationRequests: Record<string, string>[];
  /** 照合APIが受け付けた要求の`identifiers`。 */
  readonly resolveRequests: unknown[][];
  /** 一覧取得APIが受け付けた要求の`accountsUserId`。 */
  readonly externalAccountsRequests: string[];
  /** 開発者向け画面でのクライアント登録に相当する。 */
  registerClient(clientId: string, publicJwk: AccountsPublicJwk): void;
  /** 照合の1件ごとの結果を決める。既定は`no_match`とする。 */
  setResolve(handler: (identifier: unknown) => FakeResolveResult): void;
  /** DPoP proofに、指定した`nonce`を求める（RFC 9449 §8・§9）。 */
  requireDpopNonce(nonce: string): void;
  /**
   * 一覧取得APIが、そのユーザーについて返す外部アカウントを決める。
   * `null`と、決めていないユーザーは、存在しないか提供中でないとして404を返す。
   */
  setExternalAccounts(accountsUserId: string, externalAccounts: unknown[] | null): void;
  /** 一覧取得APIが、認証の後に指定したHTTPの状態で要求全体のエラーを返すようにする。 */
  failExternalAccounts(status: number): void;
  /**
   * 認可画面で本人が操作し、登録済みのcallbackへ戻るURLを返す。
   * 認可要求のClient ID・`redirect_uri`・PKCE S256・`openid`を確かめ、同意なら一回限りの認可コードを発行する。
   */
  authorize(authorizationUrl: string, authorization: FakeAuthorization): string;
}

/**
 * JWSのheaderとpayload。
 */
interface JwsParts {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
}

/**
 * 1回の照合要求に含められる識別子の上限。
 */
const RESOLVE_IDENTIFIER_LIMIT = 1_000;

/**
 * Client Credentialsで発行するAccess Tokenの有効期間（秒）。
 */
const ACCESS_TOKEN_LIFETIME_SECONDS = 900;

/**
 * ID Tokenの有効期間（秒）。
 */
const ID_TOKEN_LIFETIME_SECONDS = 300;

/**
 * ID Tokenの署名鍵の`kid`。
 * JWKSにない鍵で署名するときも同じ`kid`を付け、署名の検証で失敗させる。
 */
const ID_TOKEN_KEY_ID = "fake-accounts-id-token-key";

/**
 * 同意で発行した認可コードに結び付ける、認可要求と本人。
 */
interface IssuedCode {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  nonce: string | null;
  sub: string;
  idToken: { aud?: string; nonce?: string; unknownKey?: boolean };
}

/**
 * Accountsが公開するOpenID Providerのメタデータを返す。
 * Better Auth OAuth Providerの応答から、Pointsが検査する項目を残した形とする。
 * @see ../../../../../accounts-web-app/src/backend/routes/well-known-routes.ts
 */
export function openIdConfigurationOf(origin: string): Record<string, unknown> {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/api/auth/oauth2/authorize`,
    token_endpoint: `${origin}/api/auth/oauth2/token`,
    jwks_uri: `${origin}/api/auth/jwks`,
    scopes_supported: ["openid", "identities:read"],
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "client_credentials"],
    token_endpoint_auth_methods_supported: ["client_secret_basic", "private_key_jwt"],
    token_endpoint_auth_signing_alg_values_supported: ["ES256", "EdDSA"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
    dpop_signing_alg_values_supported: ["EdDSA", "ES256"],
    id_token_signing_alg_values_supported: ["EdDSA"],
    subject_types_supported: ["public"],
  };
}

/**
 * Accountsが公開する、照合API（`{origin}/api/v1`）の資源メタデータを返す。
 */
export function protectedResourceMetadataOf(origin: string): Record<string, unknown> {
  return {
    resource: `${origin}/api/v1`,
    authorization_servers: [origin],
    dpop_signing_alg_values_supported: ["EdDSA", "ES256"],
    scopes_supported: ["identities:read"],
    bearer_methods_supported: ["header"],
    dpop_bound_access_tokens_required: true,
  };
}

/**
 * テスト用のAccountsを作り、Workerからの外部通信の応答として登録する。
 * token endpointは、登録した公開JWKでclient assertionの署名を検証し、DPoP proofを検査する。
 * Client Credentialsでは`resource`・`scope`を、認可コードでは`redirect_uri`・PKCE S256を検査し、認可コードではEd25519で署名したID Tokenを返す。
 * 照合APIは、Access TokenとDPoP proofの鍵の結び付きを検査して、`setResolve`の結果を返す。
 * 一覧取得APIは、同じ検査の後に`setExternalAccounts`の一覧を返す。
 * 失敗の応答は、テストで`outboundNetwork.use`により同じURLの応答を先に登録して作る。
 * @see ../../../../../accounts-web-app/docs/specification/v0.1/main.ja.md
 */
export function createFakeAccounts(origin = "https://accounts.example.com"): FakeAccounts {
  const metadata = openIdConfigurationOf(origin);
  const authorizationEndpoint = String(metadata.authorization_endpoint);
  const tokenEndpoint = String(metadata.token_endpoint);
  const resolveEndpoint = `${origin}/api/v1/identities/resolve`;
  const externalAccountsEndpoint = `${origin}/api/v1/external-accounts`;
  const clients = new Map<string, AccountsPublicJwk>();
  const accessTokens = new Map<string, string>();
  const codes = new Map<string, IssuedCode>();
  const authorizationRequests: Record<string, string>[] = [];
  // ID Tokenの署名鍵と、JWKSにない同じ`kid`の鍵。
  const idTokenKeys = Promise.all([createIdTokenKey(), createIdTokenKey()]);
  const usedJtis = new Set<string>();
  const resolveRequests: unknown[][] = [];
  const externalAccountsRequests: string[] = [];
  const externalAccountsByUser = new Map<string, unknown[] | null>();
  let externalAccountsFailure: number | null = null;
  let tokenRequestCount = 0;
  let requiredNonce: string | null = null;
  let resolveHandler: (identifier: unknown) => FakeResolveResult = () => ({ status: "no_match" });

  /**
   * DPoP proofを検査する。
   * @returns 正しければproofの公開鍵のJWK Thumbprint、nonceが違えば`nonceRequired`、不正なら`null`
   */
  async function verifyDpopProof(
    request: Pick<Request, "headers" | "method" | "url">,
    accessToken: string | null,
  ): Promise<{ jkt: string } | { nonceRequired: true } | null> {
    const proof = request.headers.get("DPoP") ?? "";
    const header = decodeJsonPart(proof.split(".")[0] ?? "");
    const jwk = header?.jwk as JsonWebKey | undefined;
    if (header?.typ !== "dpop+jwt" || header.alg !== "EdDSA" || jwk === undefined || "d" in jwk) {
      return null;
    }
    const verified = await verifyJws(proof, jwk);
    if (verified === null) return null;
    const { payload } = verified;
    const url = new URL(request.url);
    const isValid =
      payload.htm === request.method &&
      payload.htu === `${url.origin}${url.pathname}` &&
      isFresh(payload.iat) &&
      typeof payload.jti === "string" &&
      !usedJtis.has(payload.jti) &&
      (accessToken === null || payload.ath === (await sha256Base64Url(accessToken)));
    if (!isValid) return null;
    if (requiredNonce !== null && payload.nonce !== requiredNonce) return { nonceRequired: true };
    usedJtis.add(String(payload.jti));
    return { jkt: await thumbprintOf(jwk) };
  }

  /**
   * `private_key_jwt`のclient assertionを検査する。
   * @returns 認証したClient ID。不正なら`null`
   */
  async function authenticateClient(form: URLSearchParams): Promise<string | null> {
    const assertion = form.get("client_assertion") ?? "";
    const clientId = form.get("client_id") ?? "";
    const publicJwk = clients.get(clientId);
    const header = decodeJsonPart(assertion.split(".")[0] ?? "");
    if (
      form.get("client_assertion_type") !==
        "urn:ietf:params:oauth:client-assertion-type:jwt-bearer" ||
      publicJwk === undefined ||
      header?.alg !== "EdDSA" ||
      header.kid !== publicJwk.kid
    ) {
      return null;
    }
    const verified = await verifyJws(assertion, publicJwk);
    if (verified === null) return null;
    const { payload } = verified;
    const now = Math.floor(Date.now() / 1000);
    const jti = `client-assertion:${String(payload.jti)}`;
    const isValid =
      payload.iss === clientId &&
      payload.sub === clientId &&
      payload.aud === tokenEndpoint &&
      typeof payload.exp === "number" &&
      payload.exp > now &&
      payload.exp - now <= 300 &&
      typeof payload.jti === "string" &&
      !usedJtis.has(jti);
    if (!isValid) return null;
    usedJtis.add(jti);
    return clientId;
  }

  /**
   * 資源APIの要求の、Access TokenとDPoP proofの結び付き・メソッド・`Content-Type`を検査する。
   * @returns 受け付けない場合のエラー応答。受け付けるなら`null`
   */
  async function rejectResourceRequest(
    request: Pick<Request, "headers" | "method" | "url">,
  ): Promise<Response | null> {
    const authorization = request.headers.get("Authorization") ?? "";
    const accessToken = authorization.startsWith("DPoP ") ? authorization.slice(5) : "";
    const proof = await verifyDpopProof(request, accessToken);
    if (proof !== null && "nonceRequired" in proof) {
      return new HttpResponse(null, {
        status: 401,
        headers: {
          "WWW-Authenticate": 'DPoP error="use_dpop_nonce", algs="EdDSA"',
          "DPoP-Nonce": requiredNonce ?? "",
        },
      });
    }
    if (proof === null || accessTokens.get(accessToken) !== proof.jkt) {
      return resourceError(401, "UNAUTHORIZED", {
        "WWW-Authenticate": 'DPoP error="invalid_token", algs="EdDSA"',
      });
    }
    if (request.method !== "QUERY") return resourceError(405, "METHOD_NOT_ALLOWED");
    if (request.headers.get("Content-Type") !== "application/json") {
      return resourceError(415, "UNSUPPORTED_MEDIA_TYPE");
    }
    return null;
  }

  /**
   * 認可コードに結び付けた本人と認可要求から、EdDSAで署名したID Tokenを作る。
   */
  async function issueIdToken(code: IssuedCode): Promise<string> {
    const [validKey, unknownKey] = await idTokenKeys;
    const now = Math.floor(Date.now() / 1000);
    return signJws(
      { alg: "EdDSA", typ: "JWT", kid: ID_TOKEN_KEY_ID },
      {
        iss: origin,
        sub: code.sub,
        aud: code.idToken.aud ?? code.clientId,
        nonce: code.idToken.nonce ?? code.nonce ?? undefined,
        iat: now,
        exp: now + ID_TOKEN_LIFETIME_SECONDS,
      },
      (code.idToken.unknownKey ? unknownKey : validKey).privateKey,
    );
  }

  /**
   * 認可画面での本人の操作を行い、callbackへ戻るURLを返す。
   * 認可要求が契約と合わなければ、テストの誤りとして例外にする。
   */
  function authorize(authorizationUrl: string, authorization: FakeAuthorization): string {
    const url = new URL(authorizationUrl);
    const query = Object.fromEntries(url.searchParams);
    const redirectUri = query.redirect_uri ?? "";
    const isValidRequest =
      `${url.origin}${url.pathname}` === authorizationEndpoint &&
      query.response_type === "code" &&
      clients.has(query.client_id ?? "") &&
      URL.canParse(redirectUri) &&
      query.code_challenge_method === "S256" &&
      (query.scope ?? "").split(" ").includes("openid");
    if (!isValidRequest) throw new Error(`認可要求が契約と合いません: ${authorizationUrl}`);
    authorizationRequests.push(query);

    const callback = new URL(redirectUri);
    if ("error" in authorization) {
      callback.searchParams.set("error", authorization.error);
    } else {
      const code = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
      codes.set(code, {
        clientId: query.client_id ?? "",
        redirectUri,
        codeChallenge: query.code_challenge ?? "",
        nonce: query.nonce ?? null,
        sub: authorization.sub,
        idToken: authorization.idToken ?? {},
      });
      callback.searchParams.set("code", code);
    }
    if (query.state !== undefined) callback.searchParams.set("state", query.state);
    callback.searchParams.set(
      "iss",
      ("callbackIss" in authorization ? authorization.callbackIss : undefined) ?? origin,
    );
    return callback.toString();
  }

  const handlers = [
    http.get(`${origin}/.well-known/openid-configuration`, () =>
      HttpResponse.json(openIdConfigurationOf(origin)),
    ),
    http.get(`${origin}/.well-known/oauth-protected-resource/api/v1`, () =>
      HttpResponse.json(protectedResourceMetadataOf(origin)),
    ),
    http.post(tokenEndpoint, async ({ request }) => {
      tokenRequestCount += 1;
      // フォームの本文はtextとして読むとworkerdが警告するため、bytesから読む。
      const form = new URLSearchParams(new TextDecoder().decode(await request.arrayBuffer()));
      const proof = await verifyDpopProof(request, null);
      if (proof !== null && "nonceRequired" in proof) {
        return oauthError(400, "use_dpop_nonce", { "DPoP-Nonce": requiredNonce ?? "" });
      }
      if (proof === null) return oauthError(400, "invalid_dpop_proof");
      const clientId = await authenticateClient(form);
      if (clientId === null) return oauthError(401, "invalid_client");
      switch (form.get("grant_type")) {
        case "client_credentials": {
          if (form.get("scope") !== "identities:read") return oauthError(400, "invalid_scope");
          if (form.get("resource") !== `${origin}/api/v1`) {
            return oauthError(400, "invalid_target");
          }
          const accessToken = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
          accessTokens.set(accessToken, proof.jkt);
          return HttpResponse.json({
            access_token: accessToken,
            token_type: "DPoP",
            expires_in: ACCESS_TOKEN_LIFETIME_SECONDS,
            scope: "identities:read",
          });
        }
        case "authorization_code": {
          const code = codes.get(form.get("code") ?? "");
          codes.delete(form.get("code") ?? "");
          const isValid =
            code !== undefined &&
            code.clientId === clientId &&
            code.redirectUri === form.get("redirect_uri") &&
            code.codeChallenge === (await sha256Base64Url(form.get("code_verifier") ?? ""));
          if (!isValid) return oauthError(400, "invalid_grant");
          // 認可コードのAccess Tokenは資源APIに使えないため、記録しない。
          return HttpResponse.json({
            access_token: encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
            token_type: "DPoP",
            expires_in: ACCESS_TOKEN_LIFETIME_SECONDS,
            scope: "openid",
            id_token: await issueIdToken(code),
          });
        }
        default:
          return oauthError(400, "unsupported_grant_type");
      }
    }),
    http.get(String(metadata.jwks_uri), async () => {
      const [{ publicJwk }] = await idTokenKeys;
      return HttpResponse.json({ keys: [publicJwk] });
    }),
    http.all(resolveEndpoint, async ({ request }) => {
      const rejection = await rejectResourceRequest(request);
      if (rejection !== null) return rejection;
      const { identifiers } = (await request.json()) as { identifiers?: unknown };
      if (!Array.isArray(identifiers) || identifiers.length > RESOLVE_IDENTIFIER_LIMIT) {
        return resourceError(400, "INVALID_VALUE");
      }
      resolveRequests.push(identifiers);
      const results = identifiers.map((identifier: unknown, index) => {
        const result = resolveHandler(identifier);
        return {
          index,
          identifier,
          status: result.status,
          accountsUserId: result.status === "matched" ? result.accountsUserId : null,
          errors:
            result.status === "invalid_input"
              ? [{ code: "INVALID_VALUE", message: "invalid", path: ["identifiers", index] }]
              : [],
        };
      });
      const hasInvalidInput = results.some(({ status }) => status === "invalid_input");
      return HttpResponse.json(
        { accountsOrigin: origin, results },
        { status: hasInvalidInput ? 400 : 200 },
      );
    }),
    http.all(externalAccountsEndpoint, async ({ request }) => {
      const rejection = await rejectResourceRequest(request);
      if (rejection !== null) return rejection;
      if (externalAccountsFailure !== null) {
        return resourceError(
          externalAccountsFailure,
          "FAILED",
          externalAccountsFailure === 429 ? { "Retry-After": "60" } : {},
        );
      }
      const { accountsUserId } = (await request.json()) as { accountsUserId?: unknown };
      if (typeof accountsUserId !== "string") return resourceError(400, "INVALID_TYPE");
      externalAccountsRequests.push(accountsUserId);
      const externalAccounts = externalAccountsByUser.get(accountsUserId) ?? null;
      return externalAccounts === null
        ? resourceError(404, "NOT_FOUND")
        : HttpResponse.json({ accountsOrigin: origin, accountsUserId, externalAccounts });
    }),
  ];
  outboundNetwork.use(...handlers);

  return {
    origin,
    authorizationEndpoint,
    tokenEndpoint,
    resolveEndpoint,
    externalAccountsEndpoint,
    get tokenRequestCount() {
      return tokenRequestCount;
    },
    authorizationRequests,
    resolveRequests,
    externalAccountsRequests,
    registerClient(clientId, publicJwk) {
      clients.set(clientId, publicJwk);
    },
    setResolve(handler) {
      resolveHandler = handler;
    },
    requireDpopNonce(nonce) {
      requiredNonce = nonce;
    },
    setExternalAccounts(accountsUserId, externalAccounts) {
      externalAccountsByUser.set(accountsUserId, externalAccounts);
    },
    failExternalAccounts(status) {
      externalAccountsFailure = status;
    },
    authorize,
  };
}

// --------------------------------------------------

/**
 * OAuthのエラー応答を作る。
 */
function oauthError(status: number, error: string, headers: Record<string, string> = {}) {
  return HttpResponse.json({ error, error_description: error }, { status, headers });
}

/**
 * Accountsの資源APIの、要求全体のエラー応答を作る。
 */
function resourceError(status: number, code: string, headers: Record<string, string> = {}) {
  return HttpResponse.json({ errors: [{ code, message: code, path: null }] }, { status, headers });
}

/**
 * ID Tokenの署名に使うEd25519鍵を作り、公開JWKを添えて返す。
 */
async function createIdTokenKey(): Promise<{ privateKey: CryptoKey; publicJwk: JsonWebKey }> {
  const keyPair = (await crypto.subtle.generateKey("Ed25519", true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const { kty, crv, x } = (await crypto.subtle.exportKey("jwk", keyPair.publicKey)) as JsonWebKey;
  return {
    privateKey: keyPair.privateKey,
    publicJwk: { kty, crv, x, kid: ID_TOKEN_KEY_ID, alg: "EdDSA", use: "sig" } as JsonWebKey,
  };
}

/**
 * headerとpayloadを、Ed25519で署名したJWSにする。
 */
async function signJws(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKey: CryptoKey,
): Promise<string> {
  const encode = (value: unknown) =>
    encodeBase64Url(new TextEncoder().encode(JSON.stringify(value)));
  const signingInput = `${encode(header)}.${encode(payload)}`;
  const signature = await crypto.subtle.sign(
    "Ed25519",
    privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${encodeBase64Url(new Uint8Array(signature))}`;
}

/**
 * JWSの1部分を、JSONとして読む。
 * @returns 読めなければ`null`
 */
function decodeJsonPart(part: string): Record<string, unknown> | null {
  try {
    return JSON.parse(new TextDecoder().decode(decodeBase64Url(part))) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * EdDSAのJWSを、公開JWKで検証する。
 * @returns 署名が正しければheaderとpayload、それ以外は`null`
 */
async function verifyJws(jws: string, publicJwk: JsonWebKey): Promise<JwsParts | null> {
  const [header = "", payload = "", signature = ""] = jws.split(".");
  const { kty, crv, x } = publicJwk;
  const key = await crypto.subtle.importKey("jwk", { kty, crv, x }, "Ed25519", false, ["verify"]);
  const isValid = await crypto.subtle.verify(
    "Ed25519",
    key,
    decodeBase64Url(signature),
    new TextEncoder().encode(`${header}.${payload}`),
  );
  const parts = { header: decodeJsonPart(header), payload: decodeJsonPart(payload) };
  return isValid && parts.header !== null && parts.payload !== null
    ? { header: parts.header, payload: parts.payload }
    : null;
}

/**
 * proofの発行時刻が、前後60秒以内かを判定する。
 */
function isFresh(issuedAt: unknown): boolean {
  return typeof issuedAt === "number" && Math.abs(Date.now() / 1000 - issuedAt) <= 60;
}

/**
 * 公開JWKのJWK Thumbprint（RFC 7638、SHA-256）を返す。
 */
function thumbprintOf({ crv, kty, x }: JsonWebKey): Promise<string> {
  return sha256Base64Url(JSON.stringify({ crv, kty, x }));
}

/**
 * 文字列のSHA-256を、base64urlで返す。
 */
async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return encodeBase64Url(new Uint8Array(digest));
}
