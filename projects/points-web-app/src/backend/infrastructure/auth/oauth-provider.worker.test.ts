import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import {
  allowInsecureRequests,
  introspectionRequest,
  processIntrospectionResponse,
  processRefreshTokenResponse,
  processRevocationResponse,
  processUserInfoResponse,
  revocationRequest,
  type TokenEndpointResponse,
  userInfoRequest,
} from "oauth4webapi";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createDpopTestProof, jwkThumbprintOf } from "../../test/support/dpop";
import {
  authorizeClient,
  clientAuthOf,
  type ClientPublicJwk,
  consentIdOf,
  type ClientSigningKey,
  decodeJwt,
  generateClientSigningKey,
  obtainTokens,
  type OAuthTestClient,
  POINTS_API_RESOURCE,
  registerOAuthClient,
  requestAuthorization,
  requestTokenWithCode,
  requestTokenWithRefresh,
} from "../../test/support/oauth-clients";
import { signInAsNewUser } from "../../test/support/oauth-login";
import { APP_ORIGIN, createTestBrowser } from "../../test/support/test-browser";
import { updateUserRow } from "../../test/support/user-rows";
import worker from "../../test/support/worker-entry";
import { getAuth } from "./auth";

/**
 * 利用者の委任で外部アプリが求める、標準と業務のscope。
 */
const DELEGATION_SCOPE = "openid profile offline_access points:read points:edit";

afterEach(() => {
  vi.useRealTimers();
});

/**
 * ログインした本人と、その本人が登録したOAuthクライアントを用意する。
 */
async function setUpClient() {
  const user = await signInAsNewUser();
  const client = await registerOAuthClient(user.browser);
  return { ...user, client };
}

/**
 * Tokenの応答の失敗の`error`を読む。
 */
async function oauthErrorOf(response: Response): Promise<{ status: number; error: unknown }> {
  const body = await response.json<{ error?: unknown }>();
  return { status: response.status, error: body.error };
}

/**
 * 標準の`adminUpdateOAuthClient`を、クライアントを登録した本人のセッションで呼び、停止・再開する。
 */
async function setClientDisabled(
  owner: { cookieHeader(): string },
  client: OAuthTestClient,
  disabled: boolean,
) {
  await getAuth(env).api.adminUpdateOAuthClient({
    headers: new Headers({ cookie: owner.cookieHeader() }),
    body: { client_id: client.clientId, update: { disabled } },
  });
}

/**
 * Refresh Tokenを取り出す。
 */
function refreshTokenOf(tokens: TokenEndpointResponse): string {
  if (tokens.refresh_token === undefined) throw new Error("Refresh Tokenがありません");
  return tokens.refresh_token;
}

/**
 * 認可サーバーと資源APIのメタデータを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#access-tokenとresource-apiの検証
 */
describe("OAuthのメタデータ", () => {
  it("OpenID ConfigurationとAuthorization Server Metadataは、issuerをPointsのoriginにし、Pointsのscopeとgrantだけを載せる", async () => {
    const browser = createTestBrowser();

    const responses = await Promise.all([
      browser.fetch("/.well-known/openid-configuration"),
      browser.fetch("/.well-known/oauth-authorization-server"),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        issuer: APP_ORIGIN,
        authorization_endpoint: `${APP_ORIGIN}/api/auth/oauth2/authorize`,
        token_endpoint: `${APP_ORIGIN}/api/auth/oauth2/token`,
        jwks_uri: `${APP_ORIGIN}/api/auth/jwks`,
        scopes_supported: [
          "openid",
          "profile",
          "offline_access",
          "points:read",
          "points:edit",
          "points:admin",
        ],
        grant_types_supported: ["authorization_code", "refresh_token"],
        token_endpoint_auth_methods_supported: expect.arrayContaining(["private_key_jwt"]),
        code_challenge_methods_supported: ["S256"],
        dpop_signing_alg_values_supported: ["EdDSA"],
        authorization_response_iss_parameter_supported: true,
      });
    }
  });

  it("Points APIの資源メタデータは、資源・認可サーバー・業務scope・DPoPの必須を載せる", async () => {
    const response = await createTestBrowser().fetch(
      "/.well-known/oauth-protected-resource/api/v1",
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      resource: POINTS_API_RESOURCE,
      authorization_servers: [APP_ORIGIN],
      scopes_supported: ["points:read", "points:edit", "points:admin"],
      bearer_methods_supported: ["header"],
      dpop_signing_alg_values_supported: ["EdDSA"],
      dpop_bound_access_tokens_required: true,
    });
  });
});

/**
 * 認可コード・PKCE・`private_key_jwt`・DPoPで発行するTokenと署名鍵を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#認可コードによる連携手順
 */
describe("認可コードによるTokenの発行", () => {
  it("DPoPの鍵に結び付いた15分のJWT Access Tokenと、Refresh Token・ID Tokenを発行し、Refresh TokenはハッシュでD1へ保存する", async () => {
    const { browser, userId, client } = await setUpClient();

    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);

    expect(tokens.token_type).toBe("dpop");
    expect(tokens.expires_in).toBe(900);
    expect(tokens.scope).toBe(DELEGATION_SCOPE);
    expect(tokens.refresh_token).toEqual(expect.any(String));
    expect(tokens.id_token).toEqual(expect.any(String));
    const { header, payload } = decodeJwt(tokens.access_token);
    expect(header).toMatchObject({ alg: "EdDSA", typ: "at+jwt", kid: expect.any(String) });
    expect(payload).toMatchObject({
      iss: APP_ORIGIN,
      sub: userId,
      azp: client.clientId,
      scope: DELEGATION_SCOPE,
      cnf: { jkt: await jwkThumbprintOf(client.dpopKey) },
    });
    expect([payload.aud].flat()).toContain(POINTS_API_RESOURCE);
    expect(Number(payload.exp) - Number(payload.iat)).toBe(900);
    const storedRefreshToken = await env.DB.prepare(
      "SELECT token FROM oauth_refresh_token WHERE user_id = ?",
    )
      .bind(userId)
      .first<string>("token");
    expect(storedRefreshToken).toEqual(expect.any(String));
    expect(storedRefreshToken).not.toBe(tokens.refresh_token);
  });
});

/**
 * JWT署名鍵の公開と保存、セッションからJWTを出さないことを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
describe("JWT署名鍵", () => {
  it("JWKSはEd25519の公開鍵だけを公開し、秘密鍵は暗号化してD1へ保存し、30日で更新する", async () => {
    const { browser, client } = await setUpClient();
    const tokens = await obtainTokens(browser, client, "openid points:read");

    const response = await createTestBrowser().fetch("/api/auth/jwks");

    expect(response.status).toBe(200);
    const { keys } = await response.json<{ keys: Record<string, unknown>[] }>();
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(key).toMatchObject({ kty: "OKP", crv: "Ed25519", alg: "EdDSA" });
      expect(key).not.toHaveProperty("d");
    }
    expect(keys.map((key) => key.kid)).toContain(decodeJwt(tokens.access_token).header.kid);
    const stored = await env.DB.prepare(
      "SELECT private_key, crv, created_at, expires_at FROM jwks",
    ).all<{ private_key: string; crv: string; created_at: number; expires_at: number }>();
    for (const row of stored.results) {
      expect(row.crv).toBe("Ed25519");
      expect(row.private_key).not.toContain('"d"');
      expect(row.expires_at - row.created_at).toBe(2_592_000_000);
    }
  });

  it("セッションの取得の応答に、セッションのJWTを付けない", async () => {
    const { browser } = await signInAsNewUser();

    const response = await browser.fetch("/api/auth/get-session");

    expect(response.status).toBe(200);
    expect(response.headers.has("set-auth-jwt")).toBe(false);
  });
});

/**
 * Refresh Tokenの更新と、再送の猶予・再利用の検知を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
describe("Refresh Tokenの更新", () => {
  it("同じDPoPの鍵で更新し、30秒以内の同じ再送には前回と同じ応答を返す", async () => {
    const { browser, client } = await setUpClient();
    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);

    const refreshed = await processRefreshTokenResponse(
      client.authorizationServer,
      client.metadata,
      await requestTokenWithRefresh(client, refreshTokenOf(tokens)),
    );
    const replayed = await processRefreshTokenResponse(
      client.authorizationServer,
      client.metadata,
      await requestTokenWithRefresh(client, refreshTokenOf(tokens)),
    );

    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
    expect(decodeJwt(refreshed.access_token).payload).toMatchObject({
      cnf: { jkt: await jwkThumbprintOf(client.dpopKey) },
    });
    expect(replayed.access_token).toBe(refreshed.access_token);
    expect(replayed.refresh_token).toBe(refreshed.refresh_token);
  });

  it("30秒を過ぎた再送は拒否し、そのクライアントと本人のRefresh Tokenをすべて失効させる", async () => {
    const { browser, client } = await setUpClient();
    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);
    const refreshed = await processRefreshTokenResponse(
      client.authorizationServer,
      client.metadata,
      await requestTokenWithRefresh(client, refreshTokenOf(tokens)),
    );
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 31_000);

    const reused = await requestTokenWithRefresh(client, refreshTokenOf(tokens));
    const latest = await requestTokenWithRefresh(client, refreshTokenOf(refreshed));

    expect(await oauthErrorOf(reused)).toEqual({ status: 400, error: "invalid_grant" });
    expect(await oauthErrorOf(latest)).toEqual({ status: 400, error: "invalid_grant" });
  });
});

/**
 * 退会済み・ログイン停止中の本人のTokenの発行と更新の拒否を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
describe("退会済み・ログイン停止中の本人", () => {
  it.each([
    ["ログイン停止中", { banned: true }],
    ["退会済み", { pointsStatus: "CLOSED" }],
  ] as const)("%sの本人の認可コードは、invalid_grantで交換しない", async (_, state) => {
    const { browser, userId, client } = await setUpClient();
    const authorization = await authorizeClient(browser, client, { scope: DELEGATION_SCOPE });
    await updateUserRow(userId, state);

    const response = await requestTokenWithCode(client, authorization);

    expect(await oauthErrorOf(response)).toEqual({ status: 400, error: "invalid_grant" });
  });

  it.each([
    ["ログイン停止中", { banned: true }],
    ["退会済み", { pointsStatus: "CLOSED" }],
  ] as const)("%sの本人のRefresh Tokenは、invalid_grantで更新しない", async (_, state) => {
    const { browser, userId, client } = await setUpClient();
    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);
    await updateUserRow(userId, state);

    const response = await requestTokenWithRefresh(client, refreshTokenOf(tokens));

    expect(await oauthErrorOf(response)).toEqual({ status: 400, error: "invalid_grant" });
  });

  it("ログイン停止を解くと、停止中に保持したRefresh Tokenで更新できる", async () => {
    const { browser, userId, client } = await setUpClient();
    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);
    await updateUserRow(userId, { banned: true });
    await requestTokenWithRefresh(client, refreshTokenOf(tokens));
    await updateUserRow(userId, { banned: false });

    const response = await requestTokenWithRefresh(client, refreshTokenOf(tokens));

    expect(response.status).toBe(200);
  });
});

/**
 * 停止中のクライアントの認可・Token発行・更新の拒否と、再開を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
describe("停止中のクライアント", () => {
  it("停止中は認可・認可コードの交換・更新を拒否し、再開すると同じRefresh Tokenで更新できる", async () => {
    const { browser, client } = await setUpClient();
    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);
    const authorization = await authorizeClient(browser, client, { scope: DELEGATION_SCOPE });
    await setClientDisabled(browser, client, true);

    const newAuthorization = await requestAuthorization(browser, client, {
      scope: DELEGATION_SCOPE,
    });
    const exchange = await requestTokenWithCode(client, authorization);
    const refresh = await requestTokenWithRefresh(client, refreshTokenOf(tokens));
    await setClientDisabled(browser, client, false);
    const resumed = await requestTokenWithRefresh(client, refreshTokenOf(tokens));

    expect(authorizationErrorOf(newAuthorization.response)).toBe("client_disabled");
    expect(await oauthErrorOf(exchange)).toEqual({ status: 400, error: "invalid_client" });
    expect(await oauthErrorOf(refresh)).toEqual({ status: 400, error: "invalid_client" });
    expect(resumed.status).toBe(200);
  });
});

/**
 * 未定義のscopeと別の資源の拒否、クライアントと資源の紐付けなしでの発行を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#access-tokenとresource-apiの検証
 */
describe("scopeと資源", () => {
  it.each(["openid points:unknown", "openid email"])(
    "未定義のscope（%s）の認可は、invalid_scopeで拒否する",
    async (scope) => {
      const { browser, client } = await setUpClient();

      const { response } = await requestAuthorization(browser, client, { scope });

      expect(authorizationErrorOf(response)).toBe("invalid_scope");
    },
  );

  it("Points API以外の資源の認可は、invalid_targetで拒否する", async () => {
    const { browser, client } = await setUpClient();

    const { response } = await requestAuthorization(browser, client, {
      scope: DELEGATION_SCOPE,
      resource: "https://other.example.com/api/v1",
    });

    expect(authorizationErrorOf(response)).toBe("invalid_target");
  });

  it("クライアントと資源の紐付けの行を作らずに、Points APIの資源のTokenを発行する", async () => {
    const { browser, client } = await setUpClient();

    await obtainTokens(browser, client, DELEGATION_SCOPE);

    const links = await env.DB.prepare("SELECT count(*) AS count FROM oauth_client_resource").first(
      "count",
    );
    expect(links).toBe(0);
  });
});

/**
 * 標準のUserInfoを、DPoPに結び付いたAccess Tokenで呼べることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#認可された本人の確認
 */
describe("UserInfo", () => {
  it("DPoP proofを付けると本人を返し、profileに同意していれば表示名も返す", async () => {
    const { browser, userId, client } = await setUpClient();
    await updateUserRow(userId, { name: "連携する本人" });
    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);

    const userInfo = await processUserInfoResponse(
      client.authorizationServer,
      client.metadata,
      userId,
      await userInfoRequest(client.authorizationServer, client.metadata, tokens.access_token, {
        DPoP: client.dpop,
        [allowInsecureRequests]: true,
      }),
    );

    expect(userInfo).toMatchObject({ sub: userId, name: "連携する本人" });
    expect(userInfo).not.toHaveProperty("email");
  });

  it("openidだけに同意したときは、表示名を返さない", async () => {
    const { browser, userId, client } = await setUpClient();
    const tokens = await obtainTokens(browser, client, "openid points:read");

    const userInfo = await processUserInfoResponse(
      client.authorizationServer,
      client.metadata,
      userId,
      await userInfoRequest(client.authorizationServer, client.metadata, tokens.access_token, {
        DPoP: client.dpop,
        [allowInsecureRequests]: true,
      }),
    );

    expect(userInfo).toEqual({ sub: userId });
  });

  it("認可したセッションの期限が切れても、日次Cronがその行を消した後は、Refresh Tokenで更新したTokenで本人を返す", async () => {
    const { browser, userId, client } = await setUpClient();
    await updateUserRow(userId, { name: "連携する本人" });
    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);
    const now = Date.now();
    await env.DB.prepare("UPDATE session SET expires_at = ? WHERE user_id = ?")
      .bind(now - 1, userId)
      .run();

    await worker.scheduled(createScheduledController({ scheduledTime: now }), env);
    const refreshed = await processRefreshTokenResponse(
      client.authorizationServer,
      client.metadata,
      await requestTokenWithRefresh(client, refreshTokenOf(tokens)),
    );
    const userInfo = await processUserInfoResponse(
      client.authorizationServer,
      client.metadata,
      userId,
      await userInfoRequest(client.authorizationServer, client.metadata, refreshed.access_token, {
        DPoP: client.dpop,
        [allowInsecureRequests]: true,
      }),
    );

    const sessions = await env.DB.prepare("SELECT id FROM session WHERE user_id = ?")
      .bind(userId)
      .all();
    expect(sessions.results).toEqual([]);
    expect(userInfo).toMatchObject({ sub: userId, name: "連携する本人" });
  });

  it.each([
    ["DPoP proofがない", null],
    ["DPoP proofのURLが違う", `${APP_ORIGIN}/api/v1/me/point-balances`],
  ])("%s要求は401で拒否する", async (_, proofUrl) => {
    const { browser, client } = await setUpClient();
    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);
    const headers = new Headers({ authorization: `DPoP ${tokens.access_token}` });
    if (proofUrl !== null) {
      const target = { method: "GET", url: proofUrl, accessToken: tokens.access_token };
      headers.set("dpop", await createDpopTestProof(client.dpopKey, target));
    }

    const response = await createTestBrowser().fetch("/api/auth/oauth2/userinfo", { headers });

    expect(response.status).toBe(401);
  });
});

/**
 * クライアントが`private_key_jwt`で使う、introspection・失効・公開鍵の更新を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携解除と外部失効
 */
describe("introspection・失効・公開鍵の更新", () => {
  it("introspectionは、有効なAccess Tokenの本人・クライアント・scopeを返す", async () => {
    const { browser, userId, client } = await setUpClient();
    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);

    const introspection = await processIntrospectionResponse(
      client.authorizationServer,
      client.metadata,
      await introspectionRequest(
        client.authorizationServer,
        client.metadata,
        client.clientAuth,
        tokens.access_token,
        { [allowInsecureRequests]: true },
      ),
    );

    expect(introspection).toMatchObject({
      active: true,
      sub: userId,
      client_id: client.clientId,
      scope: DELEGATION_SCOPE,
    });
  });

  it("失効したRefresh Tokenでは更新できない", async () => {
    const { browser, client } = await setUpClient();
    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);

    await processRevocationResponse(
      await revocationRequest(
        client.authorizationServer,
        client.metadata,
        client.clientAuth,
        refreshTokenOf(tokens),
        {
          additionalParameters: { token_type_hint: "refresh_token" },
          [allowInsecureRequests]: true,
        },
      ),
    );
    const response = await requestTokenWithRefresh(client, refreshTokenOf(tokens));

    expect(await oauthErrorOf(response)).toEqual({ status: 400, error: "invalid_grant" });
  });

  it("新旧の鍵を併記してから新しい鍵だけへ切り替えると、古い鍵のclient assertionを拒否する", async () => {
    const { browser, client } = await setUpClient();
    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);
    const newKey = await generateClientSigningKey();

    const overlapped = await rotateKeys(client, client.signingKey, [
      client.signingKey.publicJwk,
      newKey.publicJwk,
    ]);
    const switched = await rotateKeys(client, newKey, [newKey.publicJwk]);
    const withOldKey = await introspectionRequest(
      client.authorizationServer,
      client.metadata,
      client.clientAuth,
      tokens.access_token,
      { [allowInsecureRequests]: true },
    );
    const withNewKey = await introspectionRequest(
      client.authorizationServer,
      client.metadata,
      clientAuthOf(newKey),
      tokens.access_token,
      { [allowInsecureRequests]: true },
    );

    expect(overlapped.status).toBe(200);
    expect(switched.status).toBe(200);
    expect(await oauthErrorOf(withOldKey)).toEqual({ status: 401, error: "invalid_client" });
    expect(withNewKey.status).toBe(200);
  });
});

/**
 * 本人が同意を取り消すと、その本人とクライアントのTokenを消すことを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携解除と外部失効
 */
describe("同意の取消し", () => {
  it("取り消したクライアントの本人のRefresh TokenとAccess Tokenを消して更新を拒否し、ほかのクライアントのTokenは残す", async () => {
    const { browser, userId, client } = await setUpClient();
    const other = await registerOAuthClient(browser);
    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);
    // 資源を指定しない取得で、D1に保存する不透明なAccess Tokenも発行する。
    await obtainTokens(browser, client, DELEGATION_SCOPE, null);
    const otherTokens = await obtainTokens(browser, other, DELEGATION_SCOPE);
    expect(await tokenCountsOf(userId, client.clientId)).toEqual({ refresh: 2, access: 1 });

    const deleted = await browser.postJson("/api/auth/oauth2/delete-consent", {
      id: await consentIdOf(browser, client.clientId),
    });
    const refresh = await requestTokenWithRefresh(client, refreshTokenOf(tokens));
    const otherRefresh = await requestTokenWithRefresh(other, refreshTokenOf(otherTokens));

    expect(deleted.status).toBe(200);
    expect(await tokenCountsOf(userId, client.clientId)).toEqual({ refresh: 0, access: 0 });
    expect(await oauthErrorOf(refresh)).toEqual({ status: 400, error: "invalid_grant" });
    expect(otherRefresh.status).toBe(200);
  });

  it("同意し直すと、新しく発行したRefresh Tokenで更新できる", async () => {
    const { browser, client } = await setUpClient();
    await obtainTokens(browser, client, DELEGATION_SCOPE);
    await browser.postJson("/api/auth/oauth2/delete-consent", {
      id: await consentIdOf(browser, client.clientId),
    });

    const tokens = await obtainTokens(browser, client, DELEGATION_SCOPE);
    const response = await requestTokenWithRefresh(client, refreshTokenOf(tokens));

    expect(response.status).toBe(200);
  });

  it("他人の同意のIDと存在しないIDは標準の応答で拒否し、Tokenを消さない", async () => {
    const { browser, userId, client } = await setUpClient();
    await obtainTokens(browser, client, DELEGATION_SCOPE);
    const consentId = await consentIdOf(browser, client.clientId);
    const { browser: stranger } = await signInAsNewUser();

    const byStranger = await stranger.postJson("/api/auth/oauth2/delete-consent", {
      id: consentId,
    });
    const missing = await browser.postJson("/api/auth/oauth2/delete-consent", { id: "missing" });

    expect(byStranger.status).toBe(401);
    expect(missing.status).toBe(404);
    expect(await tokenCountsOf(userId, client.clientId)).toEqual({ refresh: 1, access: 0 });
  });
});

// --------------------------------------------------

/**
 * 本人とクライアントの、D1に保存したRefresh Tokenと不透明なAccess Tokenの件数を返す。
 */
async function tokenCountsOf(
  userId: string,
  clientId: string,
): Promise<{ refresh: unknown; access: unknown }> {
  const countOf = (table: string) =>
    env.DB.prepare(`SELECT count(*) AS count FROM ${table} WHERE user_id = ? AND client_id = ?`)
      .bind(userId, clientId)
      .first("count");
  return {
    refresh: await countOf("oauth_refresh_token"),
    access: await countOf("oauth_access_token"),
  };
}

/**
 * 認可要求の失敗の`error`を、リダイレクト先のクエリから読む。
 * redirect URIを信頼できる失敗はクライアントへ、信頼できない失敗はBetter Authのエラー画面へ移す。
 */
function authorizationErrorOf(response: Response): string | null {
  expect(response.status).toBe(302);
  return new URL(response.headers.get("location") ?? "").searchParams.get("error");
}

/**
 * 現在の鍵で署名したclient assertion（`aud`はこの経路のURL）と新しいJWKSを、標準の`rotate-keys`へ送る。
 */
async function rotateKeys(
  client: OAuthTestClient,
  signingKey: ClientSigningKey,
  keys: ClientPublicJwk[],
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
