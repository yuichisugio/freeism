import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { getAuth } from "../../infrastructure/auth/auth";
import { sendJson } from "../../test/support/evaluation-criteria";
import { notificationsOf } from "../../test/support/notifications";
import {
  authorizeClient,
  DpopTestBrowser,
  generateClientSigningKey,
  insertOAuthClient,
  obtainTokens,
  registerOAuthClient,
  requestAuthorization,
  requestTokenWithCode,
  rotateClientKeys,
  routeAppOriginToWorker,
  TEST_REDIRECT_URI,
} from "../../test/support/oauth-clients";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import type { TestBrowser } from "../../test/support/test-browser";
import { insertUser, removeAllAppAdmins, updateUserRow } from "../../test/support/user-rows";

beforeEach(removeAllAppAdmins);

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 登録の本文で使う、Ed25519の公開鍵。
 * 登録だけを確かめるテストでは、鍵で署名しないため固定の値にする。
 */
const PUBLIC_JWK = { kty: "OKP", crv: "Ed25519", x: "A".repeat(43), kid: "key-1" };

/**
 * 登録の本文を、指定しない項目をテストの値にして作る。
 */
function registrationOf(overrides: Record<string, unknown> = {}) {
  return {
    name: "テスト用アプリ",
    redirectUris: [TEST_REDIRECT_URI],
    jwks: { keys: [PUBLIC_JWK] },
    ...overrides,
  };
}

/**
 * クライアントの登録を送る。
 */
function postClient(browser: TestBrowser, body: unknown): Promise<Response> {
  return sendJson(browser, "POST", "/api/v1/oauth-clients", body);
}

/**
 * クライアントの一覧の取得を送る。
 */
function listClients(browser: TestBrowser, body: unknown = {}): Promise<Response> {
  return sendJson(browser, "QUERY", "/api/v1/oauth-clients", body);
}

/**
 * クライアントの更新を送る。
 */
function patchClient(browser: TestBrowser, clientId: string, body: unknown): Promise<Response> {
  return sendJson(browser, "PATCH", `/api/v1/oauth-clients/${clientId}`, body);
}

/**
 * クライアントの削除を送る。
 */
function deleteClient(browser: TestBrowser, clientId: string): Promise<Response> {
  return browser.fetch(`/api/v1/oauth-clients/${clientId}`, { method: "DELETE" });
}

/**
 * 登録が成功した応答のクライアントのIDを読む。
 */
async function clientIdOf(response: Response): Promise<string> {
  const { data } = await response.json<{ data: { clientId: string } }>();
  return data.clientId;
}

/**
 * 標準の`oauth_client`の行を読む。
 */
function clientRowOf(clientId: string) {
  return env.DB.prepare(
    `SELECT reference_id, disabled, application_type, token_endpoint_auth_method, dpop_bound_access_tokens
    FROM oauth_client WHERE client_id = ?`,
  )
    .bind(clientId)
    .first<{
      reference_id: string;
      disabled: number;
      application_type: string;
      token_endpoint_auth_method: string;
      dpop_bound_access_tokens: number;
    }>();
}

/**
 * 本人が管理者として所属する、OAuthクライアントのOrganizationの数を数える。
 */
async function oauthOrganizationCountOf(userId: string): Promise<number> {
  const count = await env.DB.prepare(
    "SELECT count(*) AS count FROM member WHERE user_id = ? AND role = 'oauthClientAdmin'",
  )
    .bind(userId)
    .first<number>("count");
  return count ?? 0;
}

/**
 * 利用者のクライアントへの同意を、標準の処理を通さずにD1へ入れる。
 */
async function insertConsent(clientId: string, userId: string): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO oauth_consent (id, client_id, user_id, scopes, created_at, updated_at)
    VALUES (?, ?, ?, '"[\\"openid\\"]"', 0, 0)`,
  )
    .bind(crypto.randomUUID(), clientId, userId)
    .run();
}

/**
 * 本人の状態の変更の通知の、対象と`detail`を返す。
 */
async function statusChangesOf(userId: string) {
  return (await notificationsOf(userId))
    .filter(({ notificationType }) => notificationType === "TARGET_STATUS_CHANGE")
    .map(({ targets, detail }) => ({ targets, detail }));
}

// --------------------------------------------------

/**
 * クライアントの登録を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1oauth-clients
 */
describe("OAuthクライアントの登録", () => {
  it("Organizationに結び付けて登録し、201と登録したクライアントを返して監査ログへ記録する", async () => {
    const { browser, userId } = await signInAsNewUser();
    await updateUserRow(userId, { name: "登録する人" });
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

    const response = await postClient(
      browser,
      registrationOf({
        name: "私のアプリ",
        uri: "https://client.example.com",
        description: "説明文",
      }),
    );

    expect(response.status).toBe(201);
    const { data } = await response.json<{ data: Record<string, unknown> }>();
    expect(data).toEqual({
      clientId: expect.any(String),
      name: "私のアプリ",
      uri: "https://client.example.com",
      description: "説明文",
      redirectUris: [TEST_REDIRECT_URI],
      jwks: { keys: [PUBLIC_JWK] },
      status: "ACTIVE",
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      admins: [{ userId, name: "登録する人", addedAt: expect.any(String) }],
    });
    const row = await clientRowOf(data.clientId as string);
    expect(row).toMatchObject({
      application_type: "web",
      token_endpoint_auth_method: "private_key_jwt",
      dpop_bound_access_tokens: 1,
    });
    const organization = await env.DB.prepare("SELECT name, slug FROM organization WHERE id = ?")
      .bind(row!.reference_id)
      .first();
    expect(organization).toEqual({
      name: "oauth-client",
      slug: `oauth-client-${row!.reference_id}`,
    });
    expect(auditOutput.mock.calls.map(([entry]) => entry)).toContainEqual(
      expect.objectContaining({
        event: "AUDIT",
        operation: "createOAuthClient",
        resourceType: "OAUTH_CLIENT",
        outcome: "SUCCESS",
      }),
    );
  });

  it("紹介URLと説明文を省くとnullとし、ローカル開発用のURLを含めばnativeとして登録する", async () => {
    const { browser } = await signInAsNewUser();

    const response = await postClient(
      browser,
      registrationOf({ redirectUris: [TEST_REDIRECT_URI, "http://127.0.0.1/callback"] }),
    );

    expect(response.status).toBe(201);
    const { data } = await response.json<{ data: Record<string, unknown> }>();
    expect(data).toMatchObject({ uri: null, description: null });
    expect(await clientRowOf(data.clientId as string)).toMatchObject({
      application_type: "native",
    });
  });

  it("本人の管理件数が5件に達していれば、409 OAUTH_CLIENT_LIMIT_REACHED で拒否し、Organizationを作らない", async () => {
    const { browser, userId } = await signInAsNewUser();
    for (let count = 0; count < 5; count += 1) {
      expect((await postClient(browser, registrationOf())).status).toBe(201);
    }

    const response = await postClient(browser, registrationOf());

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "OAUTH_CLIENT_LIMIT_REACHED" });
    expect(await oauthOrganizationCountOf(userId)).toBe(5);
  });

  it("同じセッションの別の登録でactive organizationが変わっても、作ったOrganizationに結び付ける", async () => {
    const { browser, userId } = await signInAsNewUser();
    const otherOrganization = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO organization (id, name, slug, created_at) VALUES (?1, 'oauth-client', 'oauth-client-' || ?1, 0)",
      ).bind(otherOrganization),
      env.DB.prepare(
        "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'oauthClientAdmin', 0)",
      ).bind(crypto.randomUUID(), otherOrganization, userId),
    ]);
    // 同じセッションの別の登録が、active organizationを選び直したときを再現する。
    const { api } = getAuth(env);
    const setActive = api.setActiveOrganization.bind(api);
    vi.spyOn(api, "setActiveOrganization").mockImplementation(async (context) => {
      const result = await setActive(context);
      await env.DB.prepare("UPDATE session SET active_organization_id = ? WHERE user_id = ?")
        .bind(otherOrganization, userId)
        .run();
      return result;
    });

    const response = await postClient(browser, registrationOf());

    expect(response.status).toBe(201);
    const { data } = await response.json<{ data: { clientId: string; admins: unknown[] } }>();
    expect(data.admins).toHaveLength(1);
    const { reference_id: organizationId } = (await clientRowOf(data.clientId))!;
    expect(organizationId).not.toBe(otherOrganization);
    const members = await env.DB.prepare("SELECT user_id FROM member WHERE organization_id = ?")
      .bind(organizationId)
      .all();
    expect(members.results).toEqual([{ user_id: userId }]);
  });

  it("作成から60秒を過ぎた、クライアントと結び付いていない所属だけのOrganizationは、5件に数えない", async () => {
    const { browser, userId } = await signInAsNewUser();
    for (let count = 0; count < 4; count += 1) {
      await insertOAuthClient({ adminUserIds: [userId] });
    }
    const organizationId = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO organization (id, name, slug, created_at) VALUES (?1, 'oauth-client', 'oauth-client-' || ?1, 0)",
      ).bind(organizationId),
      env.DB.prepare(
        "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'oauthClientAdmin', 0)",
      ).bind(crypto.randomUUID(), organizationId, userId),
    ]);

    const response = await postClient(browser, registrationOf());

    expect(response.status).toBe(201);
  });

  it("Better Authの標準の登録規則で拒否された登録は、422 VALIDATION_FAILED とし、Organizationを残さない", async () => {
    const { browser, userId } = await signInAsNewUser();

    const response = await postClient(
      browser,
      // Pointsの規則は通り、Better Authの規則（末尾のドット付きのlocalhost）で拒否される入力。
      registrationOf({ redirectUris: ["https://localhost./callback"] }),
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(await oauthOrganizationCountOf(userId)).toBe(0);
  });

  it.each([
    ["アプリ名が空", { name: "" }],
    ["アプリ名が101文字", { name: "あ".repeat(101) }],
    ["紹介URLがHTTP", { uri: "http://client.example.com" }],
    ["紹介URLが2,049バイト", { uri: `https://client.example.com/${"a".repeat(2_022)}` }],
    ["説明文が501文字", { description: "あ".repeat(501) }],
    ["リダイレクトURLが0件", { redirectUris: [] }],
    [
      "リダイレクトURLが11件",
      { redirectUris: Array.from({ length: 11 }, (_, i) => `${TEST_REDIRECT_URI}/${i}`) },
    ],
    [
      "リダイレクトURLが2,049バイト",
      { redirectUris: [`${TEST_REDIRECT_URI}/${"a".repeat(2_013)}`] },
    ],
    ["リダイレクトURLにfragment", { redirectUris: [`${TEST_REDIRECT_URI}#done`] }],
    ["リダイレクトURLが独自スキーム", { redirectUris: ["com.example.app:/callback"] }],
    ["リダイレクトURLがloopbackでないHTTP", { redirectUris: ["http://client.example.com/cb"] }],
    ["リダイレクトURLがHTTPSのloopback", { redirectUris: ["https://127.0.0.1/callback"] }],
    ["公開鍵が0件", { jwks: { keys: [] } }],
    ["公開鍵が11件", { jwks: { keys: Array.from({ length: 11 }, () => PUBLIC_JWK) } }],
    ["公開鍵がRSA", { jwks: { keys: [{ kty: "RSA", n: "AQAB", e: "AQAB", kid: "rsa" }] } }],
    ["公開鍵がEd448", { jwks: { keys: [{ ...PUBLIC_JWK, crv: "Ed448" }] } }],
    ["公開鍵にkidがない", { jwks: { keys: [{ kty: "OKP", crv: "Ed25519", x: "A".repeat(43) }] } }],
    ["公開鍵が秘密鍵のdを持つ", { jwks: { keys: [{ ...PUBLIC_JWK, d: "A".repeat(43) }] } }],
    ["公開鍵のalgがEdDSAでない", { jwks: { keys: [{ ...PUBLIC_JWK, alg: "ES256" }] } }],
    ["公開鍵のkidが257文字", { jwks: { keys: [{ ...PUBLIC_JWK, kid: "k".repeat(257) }] } }],
    ["公開鍵が未知の項目を持つ", { jwks: { keys: [{ ...PUBLIC_JWK, key_ops: ["verify"] }] } }],
    ["公開鍵がない", { jwks: undefined }],
  ])("%sの登録は、422 VALIDATION_FAILED で拒否する", async (_, overrides) => {
    const { browser, userId } = await signInAsNewUser();

    const response = await postClient(browser, registrationOf(overrides));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(await oauthOrganizationCountOf(userId)).toBe(0);
  });
});

/**
 * クライアントの一覧を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1oauth-clients
 */
describe("OAuthクライアントの一覧", () => {
  it("本人が管理者として所属するクライアントだけを、登録日時の新しい順、同じ時刻はClient IDの順に返す", async () => {
    const { browser, userId } = await signInAsNewUser();
    const other = await insertUser();
    const older = await insertOAuthClient({ adminUserIds: [userId], createdAt: 1_000 });
    const sameTimeB = await insertOAuthClient({
      clientId: "client_same_b",
      adminUserIds: [userId, other],
      createdAt: 2_000,
    });
    const sameTimeA = await insertOAuthClient({
      clientId: "client_same_a",
      adminUserIds: [userId],
      createdAt: 2_000,
    });
    await insertOAuthClient({ adminUserIds: [other], createdAt: 3_000 });

    const response = await listClients(browser);

    expect(response.status).toBe(200);
    const body = await response.json<{
      data: { clientId: string; admins: { userId: string }[] }[];
      meta: Record<string, unknown>;
    }>();
    expect(body.data.map(({ clientId }) => clientId)).toEqual([sameTimeA, sameTimeB, older]);
    // 同じ時刻に追加した管理者は、ユーザーIDの昇順（文字コードの順）に並ぶ。
    expect(body.data[1]!.admins.map((admin) => admin.userId)).toEqual([userId, other].sort());
    expect(body.meta).toMatchObject({ page: 1, pageSize: 20, hasPrevious: false, hasNext: false });
  });

  it("appAdminには、所属していないクライアントも20件ずつ返す", async () => {
    const appAdmin = await signInAsAppAdmin();
    const owner = await insertUser();
    const clientIds: string[] = [];
    for (let count = 0; count < 21; count += 1) {
      clientIds.push(
        await insertOAuthClient({ adminUserIds: [owner], createdAt: 4_000_000_000_000 + count }),
      );
    }

    const first = await listClients(appAdmin.browser);
    const second = await listClients(appAdmin.browser, { page: 2 });

    const firstBody = await first.json<{ data: { clientId: string }[]; meta: object }>();
    const secondBody = await second.json<{ data: { clientId: string }[]; meta: object }>();
    expect(firstBody.data.map(({ clientId }) => clientId)).toEqual(
      clientIds.toReversed().slice(0, 20),
    );
    expect(firstBody.meta).toMatchObject({ page: 1, pageSize: 20, hasNext: true });
    expect(secondBody.data[0]!.clientId).toBe(clientIds[0]);
    expect(secondBody.meta).toMatchObject({ page: 2, hasPrevious: true });
  });

  it("0以下のページは、422で拒否する", async () => {
    const { browser } = await signInAsNewUser();

    const response = await listClients(browser, { page: 0 });

    expect(response.status).toBe(422);
  });
});

/**
 * クライアントの更新・一時停止・再開を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1oauth-clientsclientid
 */
describe("OAuthクライアントの更新", () => {
  it("管理者はアプリ情報とリダイレクトURLを更新でき、application_typeも求め直す", async () => {
    const { browser } = await signInAsNewUser();
    const clientId = await clientIdOf(
      await postClient(browser, registrationOf({ description: "説明文" })),
    );
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

    const response = await patchClient(browser, clientId, {
      name: "新しい名前",
      uri: "https://new.example.com",
      description: "",
      redirectUris: ["http://localhost:3000/callback"],
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: {
        clientId,
        name: "新しい名前",
        uri: "https://new.example.com",
        description: null,
        redirectUris: ["http://localhost:3000/callback"],
        jwks: { keys: [PUBLIC_JWK] },
        status: "ACTIVE",
      },
    });
    expect(await clientRowOf(clientId)).toMatchObject({ application_type: "native" });
    expect(auditOutput.mock.calls.map(([entry]) => entry)).toContainEqual(
      expect.objectContaining({ operation: "updateOAuthClient", outcome: "SUCCESS" }),
    );
  });

  it("一時停止・再開を、共同管理者と同意が残る利用者へ通知し、退会済みとほかの人には通知しない", async () => {
    const { browser, userId: admin } = await signInAsNewUser();
    const clientId = await clientIdOf(
      await postClient(browser, registrationOf({ name: "通知のアプリ" })),
    );
    const consenter = await insertUser({ banned: true });
    const closedConsenter = await insertUser({ pointsStatus: "CLOSED" });
    const unrelated = await insertUser();
    await insertConsent(clientId, consenter);
    await insertConsent(clientId, closedConsenter);

    const stopped = await patchClient(browser, clientId, { status: "INACTIVE" });
    const again = await patchClient(browser, clientId, { status: "INACTIVE" });
    const resumed = await patchClient(browser, clientId, { status: "ACTIVE" });

    expect(await stopped.json()).toMatchObject({ data: { status: "INACTIVE" } });
    expect(again.status).toBe(200);
    expect(await resumed.json()).toMatchObject({ data: { status: "ACTIVE" } });
    const expected = ["INACTIVE", "ACTIVE"].map((status) => ({
      targets: [{ type: "OAUTH_CLIENT", id: clientId, name: "通知のアプリ" }],
      detail: { status },
    }));
    expect(await statusChangesOf(admin)).toEqual(expected);
    expect(await statusChangesOf(consenter)).toEqual(expected);
    expect(await statusChangesOf(closedConsenter)).toEqual([]);
    expect(await statusChangesOf(unrelated)).toEqual([]);
  });

  it("所属していないappAdminは利用状態だけを変更でき、ほかの項目を含む要求は403で拒否する", async () => {
    const { browser, userId: admin } = await signInAsNewUser();
    const clientId = await clientIdOf(await postClient(browser, registrationOf()));
    const appAdmin = await signInAsAppAdmin();
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

    const withName = await patchClient(appAdmin.browser, clientId, {
      status: "INACTIVE",
      name: "別の名前",
    });
    const statusOnly = await patchClient(appAdmin.browser, clientId, { status: "INACTIVE" });

    expect(withName.status).toBe(403);
    expect(await withName.json()).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(statusOnly.status).toBe(200);
    expect(await statusOnly.json()).toMatchObject({
      data: { name: "テスト用アプリ", status: "INACTIVE" },
    });
    expect(await clientRowOf(clientId)).toMatchObject({ disabled: 1 });
    expect(await statusChangesOf(admin)).toEqual([
      {
        targets: [{ type: "OAUTH_CLIENT", id: clientId, name: "テスト用アプリ" }],
        detail: { status: "INACTIVE" },
      },
    ]);
    expect(auditOutput.mock.calls.map(([entry]) => entry)).toContainEqual(
      expect.objectContaining({
        operation: "updateOAuthClient",
        outcome: "SUCCESS",
        previousStatus: "ACTIVE",
        nextStatus: "INACTIVE",
      }),
    );
  });

  it.each([
    ["項目がない", {}],
    ["公開鍵を含む", { jwks: { keys: [PUBLIC_JWK] } }],
    ["紹介URLのnull", { uri: null }],
    ["未定義の利用状態", { status: "DELETED" }],
    ["空のアプリ名", { name: "" }],
  ])("%s更新は、422 VALIDATION_FAILED で拒否する", async (_, body) => {
    const { browser } = await signInAsNewUser();
    const clientId = await clientIdOf(await postClient(browser, registrationOf()));

    const response = await patchClient(browser, clientId, body);

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("管理者でない利用者は403、存在しないクライアントは404で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const clientId = await clientIdOf(await postClient(browser, registrationOf()));
    const other = await signInAsNewUser();

    const forbidden = await patchClient(other.browser, clientId, { name: "別の名前" });
    const missing = await patchClient(browser, "missing-client", { name: "別の名前" });

    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
  });

  it("所属していないappAdminが停止すると、新しい認可と認可コードの交換を拒否し、発行済みのAccess Tokenは使え、再開すると新しい認可が通る", async () => {
    const { browser } = await signInAsNewUser();
    const client = await registerOAuthClient(browser);
    const tokens = await obtainTokens(browser, client, "openid points:read");
    const authorization = await authorizeClient(browser, client, { scope: "openid points:read" });
    const appAdmin = await signInAsAppAdmin();
    await patchClient(appAdmin.browser, client.clientId, { status: "INACTIVE" });

    const newAuthorization = await requestAuthorization(browser, client, {
      scope: "openid points:read",
    });
    const exchange = await requestTokenWithCode(client, authorization);
    const issued = await sendJson(
      new DpopTestBrowser(client, tokens.access_token),
      "QUERY",
      "/api/v1/me/point-balances",
      {},
    );
    await patchClient(appAdmin.browser, client.clientId, { status: "ACTIVE" });
    const resumed = await requestAuthorization(browser, client, { scope: "openid points:read" });

    expect(
      new URL(newAuthorization.response.headers.get("location")!).searchParams.get("error"),
    ).toBe("client_disabled");
    expect(exchange.status).toBe(400);
    expect(issued.status).toBe(200);
    expect(resumed.response.status).toBe(302);
    expect(
      new URL(resumed.response.headers.get("location")!, "http://localhost").searchParams.get(
        "error",
      ),
    ).toBeNull();
  });
});

/**
 * クライアントの削除を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#delete-apiv1oauth-clientsclientid
 */
describe("OAuthクライアントの削除", () => {
  it("クライアント・Organization・管理者所属・同意・Tokenを消し、削除の直前の関係へ通知する", async () => {
    const { browser, userId: admin } = await signInAsNewUser();
    const client = await registerOAuthClient(browser, { name: "消すアプリ" });
    const consenter = await signInAsNewUser();
    await obtainTokens(consenter.browser, client, "openid offline_access points:read", null);
    const { reference_id: organizationId } = (await clientRowOf(client.clientId))!;
    const auditOutput = vi.spyOn(console, "info").mockImplementation(() => {});

    const response = await deleteClient(browser, client.clientId);

    expect(response.status).toBe(204);
    const counts = await env.DB.prepare(
      `SELECT
        (SELECT count(*) FROM oauth_client WHERE client_id = ?1) AS clients,
        (SELECT count(*) FROM organization WHERE id = ?2) AS organizations,
        (SELECT count(*) FROM member WHERE organization_id = ?2) AS members,
        (SELECT count(*) FROM oauth_consent WHERE client_id = ?1) AS consents,
        (SELECT count(*) FROM oauth_refresh_token WHERE client_id = ?1) AS refreshTokens,
        (SELECT count(*) FROM oauth_access_token WHERE client_id = ?1) AS accessTokens`,
    )
      .bind(client.clientId, organizationId)
      .first();
    expect(counts).toEqual({
      clients: 0,
      organizations: 0,
      members: 0,
      consents: 0,
      refreshTokens: 0,
      accessTokens: 0,
    });
    const expected = [
      {
        targets: [{ type: "OAUTH_CLIENT", id: client.clientId, name: "消すアプリ" }],
        detail: { status: "DELETED" },
      },
    ];
    expect(await statusChangesOf(admin)).toEqual(expected);
    expect(await statusChangesOf(consenter.userId)).toEqual(expected);
    expect(auditOutput.mock.calls.map(([entry]) => entry)).toContainEqual(
      expect.objectContaining({ operation: "deleteOAuthClient", outcome: "SUCCESS" }),
    );
    expect((await deleteClient(browser, client.clientId)).status).toBe(404);
  });

  it("所属していないappAdminも削除でき、管理者でない利用者は403で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const clientId = await clientIdOf(await postClient(browser, registrationOf()));
    const other = await signInAsNewUser();
    const appAdmin = await signInAsAppAdmin();

    const forbidden = await deleteClient(other.browser, clientId);
    const deleted = await deleteClient(appAdmin.browser, clientId);

    expect(forbidden.status).toBe(403);
    expect(deleted.status).toBe(204);
    expect(await clientRowOf(clientId)).toBeNull();
  });
});

/**
 * 登録したクライアントで、標準の認可・公開鍵の更新・DPoPの結び付きが働くことを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
describe("登録したクライアントの認可", () => {
  beforeEach(() => {
    routeAppOriginToWorker();
  });

  it("ローカル開発用のURLは、ポートだけが違うredirect_uriでも認可とTokenの交換が通る", async () => {
    const { browser } = await signInAsNewUser();
    const client = await registerOAuthClient(browser, {
      redirectUris: ["http://127.0.0.1/callback"],
    });
    const redirectUri = "http://127.0.0.1:53123/callback";

    const authorization = await authorizeClient(browser, client, {
      scope: "openid points:read",
      redirectUri,
    });
    const exchange = await requestTokenWithCode(client, authorization);

    expect(authorization.callback.origin).toBe("http://127.0.0.1:53123");
    expect(authorization.callback.searchParams.get("code")).not.toBeNull();
    expect(exchange.status).toBe(200);
  });

  it("resourceを省いた交換でも、DPoP proofのない要求は拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const client = await registerOAuthClient(browser);
    const authorization = await authorizeClient(browser, client, {
      scope: "openid",
      resource: null,
    });

    const response = await requestTokenWithCode(client, authorization, null, { dpop: false });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: "invalid_dpop_proof" });
  });

  it("登録した公開鍵は、クライアント自身が標準のrotate-keysで、新旧の併記を経て新しい鍵へ切り替えられる", async () => {
    const { browser } = await signInAsNewUser();
    const client = await registerOAuthClient(browser);
    const oldKey = client.signingKey;
    const newKey = await generateClientSigningKey();

    const overlapped = await rotateClientKeys(client, oldKey, [oldKey.publicJwk, newKey.publicJwk]);
    const switched = await rotateClientKeys(client, newKey, [newKey.publicJwk]);
    const withOldKey = await rotateClientKeys(client, oldKey, [newKey.publicJwk]);
    const listed = await listClients(browser);

    expect(overlapped.status).toBe(200);
    expect(switched.status).toBe(200);
    expect(withOldKey.status).toBe(401);
    const { data } = await listed.json<{ data: { clientId: string; jwks: unknown }[] }>();
    expect(data.find(({ clientId }) => clientId === client.clientId)?.jwks).toEqual({
      keys: [newKey.publicJwk],
    });
  });

  it.each([
    ["RSAの鍵を含む", [{ kty: "RSA", n: "AQAB", e: "AQAB", kid: "rsa" }]],
    ["kidのない鍵を含む", [{ kty: "OKP", crv: "Ed25519", x: "A".repeat(43) }]],
    ["11件の鍵", Array.from({ length: 11 }, () => PUBLIC_JWK)],
    ["秘密鍵のdを含む", [{ ...PUBLIC_JWK, d: "A".repeat(43) }]],
    ["未知の項目で大きくした鍵", [{ ...PUBLIC_JWK, padding: "a".repeat(1_000_000) }]],
    ["kidが257文字の鍵", [{ ...PUBLIC_JWK, kid: "k".repeat(257) }]],
  ])(
    "標準のrotate-keysでも、%sは400 invalid_client_metadata で拒否し、公開鍵を変えない",
    async (_, keys) => {
      const { browser } = await signInAsNewUser();
      const client = await registerOAuthClient(browser);

      const response = await rotateClientKeys(client, client.signingKey, keys);

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: "invalid_client_metadata" });
      const row = await env.DB.prepare("SELECT jwks FROM oauth_client WHERE client_id = ?")
        .bind(client.clientId)
        .first<{ jwks: string }>();
      expect(JSON.parse(row!.jwks)).toEqual({ keys: [client.signingKey.publicJwk] });
    },
  );
});
