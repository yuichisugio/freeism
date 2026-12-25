import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { HttpResponse, http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { createApp } from "../../app";
import { withCountedD1 } from "../../infrastructure/db/counting-d1-database";
import { insertEvaluationCriterion, sendJson } from "../../test/support/evaluation-criteria";
import {
  createFakeAccounts,
  type FakeAccounts,
  openIdConfigurationOf,
} from "../../test/support/fake-accounts";
import { signInAsAppAdmin, signInAsNewUser } from "../../test/support/oauth-login";
import { outboundNetwork } from "../../test/support/outbound-network";
import { insertLedgerEntry } from "../../test/support/point-ledger";
import { APP_ORIGIN, createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { insertUser, removeAllAppAdmins, updateUserRow } from "../../test/support/user-rows";
import type { AccountsPublicJwk } from "../../usecases/ports/accounts-gateway";

const ORIGIN = "https://accounts.example.com";
const CLIENT_ID = "points-client";
const ADMIN_PATH = "/api/v1/admin/accounts-connections";

/**
 * 管理者向けの応答の接続先。
 */
interface AdminConnectionView {
  id: string;
  origin: string;
  displayName: string;
  status: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  clientId: string | null;
  registration: {
    applicationName: string;
    applicationUrl: string;
    redirectUri: string;
    jwks: { keys: AccountsPublicJwk[] };
  } | null;
}

let fake: FakeAccounts;

beforeEach(removeAllAppAdmins);

// D1はテストファイルごとに分かれるため、各テストを接続先のない状態から始める。
beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM account WHERE provider_id LIKE 'accounts-%'"),
    env.DB.prepare("DELETE FROM accounts_connection"),
  ]);
  fake = createFakeAccounts(ORIGIN);
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * 接続先の作成を送る。
 */
function postConnection(browser: TestBrowser, body: unknown): Promise<Response> {
  return sendJson(browser, "POST", ADMIN_PATH, body);
}

/**
 * 接続先の有効化・取り下げを送る。
 */
function patchConnection(browser: TestBrowser, id: string, body: unknown): Promise<Response> {
  return sendJson(browser, "PATCH", `${ADMIN_PATH}/${id}`, body);
}

/**
 * 接続先の一覧を取得する。
 */
function queryConnections(browser: TestBrowser, body: unknown = {}): Promise<Response> {
  return sendJson(browser, "QUERY", "/api/v1/accounts-connections", body);
}

/**
 * 接続先を作成し、応答の接続先を返す。
 */
async function createConnection(
  browser: TestBrowser,
  { origin = ORIGIN, displayName = "Example Accounts" } = {},
): Promise<AdminConnectionView> {
  const response = await postConnection(browser, { origin, displayName });
  expect(response.status).toBe(201);
  return (await response.json<{ data: AdminConnectionView }>()).data;
}

/**
 * 管理画面の表示に従って、署名用の公開鍵とClient IDをテスト用のAccountsへ登録する。
 */
function registerClient(connection: AdminConnectionView, clientId = CLIENT_ID): void {
  fake.registerClient(clientId, connection.registration!.jwks.keys[0]!);
}

/**
 * 接続先を作成してAccountsへ登録し、有効化した応答の接続先を返す。
 */
async function createActiveConnection(browser: TestBrowser): Promise<AdminConnectionView> {
  const connection = await createConnection(browser);
  registerClient(connection);
  const response = await patchConnection(browser, connection.id, {
    status: "ACTIVE",
    expectedVersion: 1,
    clientId: CLIENT_ID,
  });
  expect(response.status).toBe(200);
  return (await response.json<{ data: AdminConnectionView }>()).data;
}

/**
 * 接続先の行を、APIを通さずにD1へ入れる。
 * 一覧の並びと絞り込みを、Accountsへの登録の手順を繰り返さずに確かめるために使う。
 */
async function insertConnectionRow({
  id,
  displayName,
  status,
  createdAt,
}: {
  id: string;
  displayName: string;
  status: "PENDING_CLIENT_REGISTRATION" | "ACTIVE" | "WITHDRAWN";
  createdAt: number;
}): Promise<void> {
  const jwk = JSON.stringify({
    kty: "OKP",
    crv: "Ed25519",
    x: id,
    kid: id,
    alg: "EdDSA",
    use: "sig",
  });
  const ciphertext = status === "WITHDRAWN" ? null : "ciphertext";
  await env.DB.prepare(
    `INSERT INTO accounts_connection
      (id, origin, display_name, client_id, status, signing_public_jwk, signing_private_key_ciphertext,
       dpop_public_jwk, dpop_private_key_ciphertext, version, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  )
    .bind(
      id,
      `https://${id}.example.com`,
      displayName,
      status === "PENDING_CLIENT_REGISTRATION" ? null : `client-${id}`,
      status,
      jwk,
      ciphertext,
      jwk,
      ciphertext,
      createdAt,
      createdAt,
    )
    .run();
}

/**
 * 接続先の状態と保存した列をD1から読む。
 */
function findConnectionRow(id: string) {
  return env.DB.prepare(
    `SELECT status, client_id AS clientId, version,
      signing_private_key_ciphertext AS signingCiphertext, dpop_private_key_ciphertext AS dpopCiphertext
    FROM accounts_connection WHERE id = ?`,
  )
    .bind(id)
    .first();
}

/**
 * 接続先の行の数をD1から数える。
 */
async function countConnectionRows(): Promise<number> {
  const row = await env.DB.prepare("SELECT count(*) AS count FROM accounts_connection").first<{
    count: number;
  }>();
  return row!.count;
}

/**
 * 標準Accountの連携の行を、APIを通さずにD1へ入れる。
 */
async function insertAccountRow(userId: string, providerId: string): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, 0, 0)`,
  )
    .bind(crypto.randomUUID(), crypto.randomUUID(), providerId, userId)
    .run();
}

/**
 * 接続先ごとのユーザー連携の行の数を、認証元のIDを鍵としてD1から読む。
 */
async function countAccountsLinkRows(): Promise<Record<string, number>> {
  const { results } = await env.DB.prepare(
    `SELECT provider_id AS providerId, count(*) AS count FROM account
    WHERE provider_id LIKE 'accounts-%' GROUP BY provider_id`,
  ).all<{ providerId: string; count: number }>();
  return Object.fromEntries(results.map(({ providerId, count }) => [providerId, count]));
}

/**
 * 構造化ログの出力を捕まえ、監査と全体の出力を返す関数を作る。
 */
function captureLogs(): { audits: () => Record<string, unknown>[]; all: () => unknown[] } {
  const outputs = (["info", "warn", "error"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
  const all = () => outputs.flatMap((output) => output.mock.calls.flat());
  return {
    audits: () =>
      all()
        .map((entry) => entry as Record<string, unknown>)
        .filter((entry) => entry.event === "AUDIT"),
    all,
  };
}

/**
 * Problem Detailsの`code`と`errors`を返す。
 */
async function problemOf(response: Response) {
  const body = await response.json<{ code: string; errors?: unknown[] }>();
  return { status: response.status, code: body.code, errors: body.errors };
}

/**
 * 有効化の要求が、接続先の状態を変えなかったことを確かめる。
 */
async function expectStillPending(id: string): Promise<void> {
  expect(await findConnectionRow(id)).toMatchObject({
    status: "PENDING_CLIENT_REGISTRATION",
    clientId: null,
    version: 1,
  });
}

// --------------------------------------------------

/**
 * 接続先の作成を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#post-apiv1adminaccounts-connections
 */
describe("接続先の作成", () => {
  it("originを直列化し、表示名の前後の空白を除いて、登録待ちの接続先と登録用の情報を返す", async () => {
    const { browser } = await signInAsAppAdmin();
    const logs = captureLogs();

    const response = await postConnection(browser, {
      origin: "https://Accounts.Example.com:443",
      displayName: "  Example Accounts  ",
    });

    expect(response.status).toBe(201);
    const { data } = await response.json<{ data: AdminConnectionView }>();
    expect(data).toStrictEqual({
      id: expect.stringMatching(/^acon_[0-9a-f-]{36}$/),
      origin: ORIGIN,
      displayName: "Example Accounts",
      status: "PENDING_CLIENT_REGISTRATION",
      version: 1,
      createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/),
      updatedAt: data.createdAt,
      clientId: null,
      registration: {
        applicationName: "Freeism Points",
        applicationUrl: APP_ORIGIN,
        redirectUri: `${APP_ORIGIN}/api/auth/callback/accounts-${data.id}`,
        jwks: {
          keys: [
            {
              kty: "OKP",
              crv: "Ed25519",
              x: expect.any(String),
              kid: expect.any(String),
              alg: "EdDSA",
              use: "sig",
            },
          ],
        },
      },
    });
    expect(await findConnectionRow(data.id)).toEqual({
      status: "PENDING_CLIENT_REGISTRATION",
      clientId: null,
      version: 1,
      signingCiphertext: expect.any(String),
      dpopCiphertext: expect.any(String),
    });
    expect(logs.audits()).toEqual([
      expect.objectContaining({
        operation: "createAccountsConnection",
        resourceType: "ACCOUNTS_CONNECTION",
        outcome: "SUCCESS",
        code: "OK",
        nextStatus: "PENDING_CLIENT_REGISTRATION",
      }),
    ]);
    expect(JSON.stringify(logs.all())).not.toMatch(/acon_|accounts\.example\.com/);
  });

  it("表示名はコードポイントで100文字まで受け付ける", async () => {
    const { browser } = await signInAsAppAdmin();

    const response = await postConnection(browser, {
      origin: ORIGIN,
      displayName: "😀".repeat(100),
    });

    expect(response.status).toBe(201);
  });

  it.each<[string, Record<string, unknown>, string, string]>([
    [
      "originがpathを含む",
      { origin: `${ORIGIN}/settings` },
      "origin",
      "ACCOUNTS_CONNECTION_ORIGIN_INVALID",
    ],
    [
      "originがqueryを含む",
      { origin: `${ORIGIN}?user=123` },
      "origin",
      "ACCOUNTS_CONNECTION_ORIGIN_INVALID",
    ],
    [
      "originがfragmentを含む",
      { origin: `${ORIGIN}#top` },
      "origin",
      "ACCOUNTS_CONNECTION_ORIGIN_INVALID",
    ],
    [
      "originがuserinfoを含む",
      { origin: "https://user@accounts.example.com" },
      "origin",
      "ACCOUNTS_CONNECTION_ORIGIN_INVALID",
    ],
    [
      "originがloopback以外のHTTP",
      { origin: "http://accounts.example.com" },
      "origin",
      "ACCOUNTS_CONNECTION_ORIGIN_INVALID",
    ],
    ["originが文字列でない", { origin: 123 }, "origin", "ACCOUNTS_CONNECTION_ORIGIN_INVALID"],
    [
      "表示名が空白だけ",
      { displayName: "   " },
      "displayName",
      "ACCOUNTS_CONNECTION_DISPLAY_NAME_INVALID",
    ],
    [
      "表示名が101文字",
      { displayName: "a".repeat(101) },
      "displayName",
      "ACCOUNTS_CONNECTION_DISPLAY_NAME_INVALID",
    ],
  ])("%s場合は、422で項目のコードを返し、何も保存しない", async (_, patch, field, code) => {
    const { browser } = await signInAsAppAdmin();

    const response = await postConnection(browser, {
      origin: ORIGIN,
      displayName: "Example Accounts",
      ...patch,
    });

    expect(await problemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [{ field, code, message: expect.any(String) }],
    });
    expect(await countConnectionRows()).toBe(0);
  });

  it("ローカルでは、loopbackのHTTPのoriginを受け付ける", async () => {
    const { browser } = await signInAsAppAdmin();
    createFakeAccounts("http://localhost:5173");

    const connection = await createConnection(browser, { origin: "http://localhost:5173" });

    expect(connection.origin).toBe("http://localhost:5173");
  });

  it("ローカル以外では、loopbackのHTTPのoriginを受け付けない", async () => {
    const stagingApp = createApp();
    const { browser, userId } = await signInAsNewUser({
      fetch: async (request) =>
        stagingApp.fetch(
          request,
          { ...withCountedD1(env), APP_ENV: "staging" },
          createExecutionContext(),
        ),
    });
    await updateUserRow(userId, { role: "appAdmin" });
    createFakeAccounts("http://localhost:5173");

    const response = await postConnection(browser, {
      origin: "http://localhost:5173",
      displayName: "Local Accounts",
    });

    expect(await problemOf(response)).toMatchObject({
      status: 422,
      errors: [
        expect.objectContaining({ field: "origin", code: "ACCOUNTS_CONNECTION_ORIGIN_INVALID" }),
      ],
    });
  });

  it("同じoriginの取り下げていない接続先があれば、409で拒否する", async () => {
    const { browser } = await signInAsAppAdmin();
    await createConnection(browser);

    const response = await postConnection(browser, {
      origin: "https://ACCOUNTS.example.com",
      displayName: "Duplicated",
    });

    expect(await problemOf(response)).toMatchObject({
      status: 409,
      code: "ACCOUNTS_CONNECTION_ORIGIN_DUPLICATED",
    });
    expect(await countConnectionRows()).toBe(1);
  });

  it("取り下げた接続先と同じoriginで、新しい接続先を作れる", async () => {
    const { browser } = await signInAsAppAdmin();
    const withdrawn = await createConnection(browser);
    await patchConnection(browser, withdrawn.id, { status: "WITHDRAWN", expectedVersion: 1 });

    const connection = await createConnection(browser);

    expect(connection.id).not.toBe(withdrawn.id);
    expect(await countConnectionRows()).toBe(2);
  });

  it.each<[string, Record<string, unknown>]>([
    ["issuerがoriginと異なる", { issuer: "https://other.example.com" }],
    ["DPoPのEdDSAに対応しない", { dpop_signing_alg_values_supported: ["ES256"] }],
  ])("メタデータの%s場合は、422で拒否し、何も保存しない", async (_, patch) => {
    const { browser } = await signInAsAppAdmin();
    outboundNetwork.use(
      http.get(`${ORIGIN}/.well-known/openid-configuration`, () =>
        HttpResponse.json({ ...openIdConfigurationOf(ORIGIN), ...patch }),
      ),
    );

    const response = await postConnection(browser, { origin: ORIGIN, displayName: "Example" });

    expect(await problemOf(response)).toMatchObject({
      status: 422,
      code: "ACCOUNTS_DISCOVERY_INVALID",
    });
    expect(await countConnectionRows()).toBe(0);
  });

  it("接続先が回数制限で一時的に使えない場合は、503と待ち時間の`Retry-After`を返す", async () => {
    const { browser } = await signInAsAppAdmin();
    outboundNetwork.use(
      http.get(
        `${ORIGIN}/.well-known/openid-configuration`,
        () => new HttpResponse(null, { status: 429, headers: { "Retry-After": "30" } }),
      ),
    );

    const response = await postConnection(browser, { origin: ORIGIN, displayName: "Example" });

    expect(response.headers.get("Retry-After")).toBe("30");
    expect(await problemOf(response)).toMatchObject({
      status: 503,
      code: "DEPENDENCY_UNAVAILABLE",
    });
    expect(await countConnectionRows()).toBe(0);
  });

  it("待ち時間が分からない一時的な失敗では、`Retry-After`を付けずに503を返す", async () => {
    const { browser } = await signInAsAppAdmin();
    outboundNetwork.use(
      http.get(`${ORIGIN}/.well-known/openid-configuration`, () => HttpResponse.error()),
    );

    const response = await postConnection(browser, { origin: ORIGIN, displayName: "Example" });

    expect(response.headers.get("Retry-After")).toBeNull();
    expect(await problemOf(response)).toMatchObject({
      status: 503,
      code: "DEPENDENCY_UNAVAILABLE",
    });
  });

  it("接続先の応答待ちが時間切れになった場合は、504を返す", async () => {
    const { browser } = await signInAsAppAdmin();
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new DOMException("The operation timed out.", "TimeoutError"),
    );

    const response = await postConnection(browser, { origin: ORIGIN, displayName: "Example" });

    expect(await problemOf(response)).toMatchObject({
      status: 504,
      code: "DEPENDENCY_UNAVAILABLE",
    });
  });

  it("`appAdmin`以外は、403で拒否する", async () => {
    const { browser } = await signInAsNewUser();
    const logs = captureLogs();

    const response = await postConnection(browser, { origin: ORIGIN, displayName: "Example" });

    expect(await problemOf(response)).toMatchObject({ status: 403, code: "PERMISSION_DENIED" });
    expect(await countConnectionRows()).toBe(0);
    expect(logs.audits()).toEqual([
      expect.objectContaining({
        operation: "createAccountsConnection",
        outcome: "REJECTED",
        code: "PERMISSION_DENIED",
      }),
    ]);
  });
});

/**
 * 接続先の有効化を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1adminaccounts-connectionsaccountsconnectionid
 */
describe("接続先の有効化", () => {
  it("登録したClient IDと保存した鍵でAccess Tokenを取得できたら、利用可能にする", async () => {
    const { browser } = await signInAsAppAdmin();
    const connection = await createConnection(browser);
    registerClient(connection);
    const logs = captureLogs();

    const response = await patchConnection(browser, connection.id, {
      status: "ACTIVE",
      expectedVersion: 1,
      clientId: `  ${CLIENT_ID}  `,
    });

    expect(response.status).toBe(200);
    const { data } = await response.json<{ data: AdminConnectionView }>();
    expect(data).toStrictEqual({
      ...connection,
      status: "ACTIVE",
      clientId: CLIENT_ID,
      version: 2,
      updatedAt: expect.any(String),
    });
    expect(fake.tokenRequestCount).toBe(1);
    expect(await findConnectionRow(connection.id)).toMatchObject({
      status: "ACTIVE",
      clientId: CLIENT_ID,
      version: 2,
    });
    expect(logs.audits()).toEqual([
      expect.objectContaining({
        operation: "updateAccountsConnection",
        resourceType: "ACCOUNTS_CONNECTION",
        outcome: "SUCCESS",
        previousStatus: "PENDING_CLIENT_REGISTRATION",
        nextStatus: "ACTIVE",
      }),
    ]);
    expect(JSON.stringify(logs.all())).not.toMatch(/acon_|accounts\.example\.com|points-client/);
  });

  it("Accountsがクライアントの認証を拒否したら、422で拒否し、登録待ちを保つ", async () => {
    const { browser } = await signInAsAppAdmin();
    const connection = await createConnection(browser);

    const response = await patchConnection(browser, connection.id, {
      status: "ACTIVE",
      expectedVersion: 1,
      clientId: "unregistered-client",
    });

    expect(await problemOf(response)).toMatchObject({
      status: 422,
      code: "ACCOUNTS_CLIENT_VERIFICATION_FAILED",
    });
    await expectStillPending(connection.id);
  });

  it("メタデータを取得し直し、条件を満たさなければ422で拒否し、登録待ちを保つ", async () => {
    const { browser } = await signInAsAppAdmin();
    const connection = await createConnection(browser);
    registerClient(connection);
    outboundNetwork.use(
      http.get(`${ORIGIN}/.well-known/openid-configuration`, () =>
        HttpResponse.json({
          ...openIdConfigurationOf(ORIGIN),
          issuer: "https://other.example.com",
        }),
      ),
    );

    const response = await patchConnection(browser, connection.id, {
      status: "ACTIVE",
      expectedVersion: 1,
      clientId: CLIENT_ID,
    });

    expect(await problemOf(response)).toMatchObject({
      status: 422,
      code: "ACCOUNTS_DISCOVERY_INVALID",
    });
    expect(fake.tokenRequestCount).toBe(0);
    await expectStillPending(connection.id);
  });

  it("Accountsの応答が契約と合わなければ、502を返し、登録待ちを保つ", async () => {
    const { browser } = await signInAsAppAdmin();
    const connection = await createConnection(browser);
    registerClient(connection);
    outboundNetwork.use(
      http.post(fake.tokenEndpoint, () =>
        HttpResponse.json({ access_token: "token", token_type: "Bearer", expires_in: 900 }),
      ),
    );

    const response = await patchConnection(browser, connection.id, {
      status: "ACTIVE",
      expectedVersion: 1,
      clientId: CLIENT_ID,
    });

    expect(await problemOf(response)).toMatchObject({
      status: 502,
      code: "DEPENDENCY_UNAVAILABLE",
    });
    await expectStillPending(connection.id);
  });

  it.each<[string, Record<string, unknown>]>([
    ["空白だけ", { clientId: "   " }],
    ["256文字", { clientId: "a".repeat(256) }],
  ])("Client IDが%sの場合は、422で項目のコードを返す", async (_, patch) => {
    const { browser } = await signInAsAppAdmin();
    const connection = await createConnection(browser);

    const response = await patchConnection(browser, connection.id, {
      status: "ACTIVE",
      expectedVersion: 1,
      ...patch,
    });

    expect(await problemOf(response)).toEqual({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [
        { field: "clientId", code: "ACCOUNTS_CLIENT_ID_INVALID", message: expect.any(String) },
      ],
    });
    await expectStillPending(connection.id);
  });

  it("存在しない接続先は、404を返す", async () => {
    const { browser } = await signInAsAppAdmin();

    const response = await patchConnection(browser, "acon_missing", {
      status: "ACTIVE",
      expectedVersion: 1,
      clientId: CLIENT_ID,
    });

    expect(await problemOf(response)).toMatchObject({
      status: 404,
      code: "ACCOUNTS_CONNECTION_NOT_FOUND",
    });
  });

  it("二度押しの2回目は、`version`より先に状態の409で拒否する", async () => {
    const { browser } = await signInAsAppAdmin();
    const connection = await createActiveConnection(browser);

    const response = await patchConnection(browser, connection.id, {
      status: "ACTIVE",
      expectedVersion: 1,
      clientId: CLIENT_ID,
    });

    expect(await problemOf(response)).toMatchObject({
      status: 409,
      code: "ACCOUNTS_CONNECTION_NOT_PENDING",
    });
    expect(fake.tokenRequestCount).toBe(1);
  });

  it("取り下げた接続先は、409で拒否する", async () => {
    const { browser } = await signInAsAppAdmin();
    const connection = await createConnection(browser);
    await patchConnection(browser, connection.id, { status: "WITHDRAWN", expectedVersion: 1 });

    const response = await patchConnection(browser, connection.id, {
      status: "ACTIVE",
      expectedVersion: 2,
      clientId: CLIENT_ID,
    });

    expect(await problemOf(response)).toMatchObject({
      status: 409,
      code: "ACCOUNTS_CONNECTION_NOT_PENDING",
    });
  });

  it("`expectedVersion`が現在の`version`と違えば、Accountsへ問い合わせずに409で拒否する", async () => {
    const { browser } = await signInAsAppAdmin();
    const connection = await createConnection(browser);
    registerClient(connection);

    const response = await patchConnection(browser, connection.id, {
      status: "ACTIVE",
      expectedVersion: 2,
      clientId: CLIENT_ID,
    });

    expect(await problemOf(response)).toMatchObject({ status: 409, code: "VERSION_CONFLICT" });
    expect(fake.tokenRequestCount).toBe(0);
    await expectStillPending(connection.id);
  });

  it("`appAdmin`以外は、403で拒否する", async () => {
    const admin = await signInAsAppAdmin();
    const connection = await createConnection(admin.browser);
    registerClient(connection);
    const { browser } = await signInAsNewUser();

    const response = await patchConnection(browser, connection.id, {
      status: "ACTIVE",
      expectedVersion: 1,
      clientId: CLIENT_ID,
    });

    expect(await problemOf(response)).toMatchObject({ status: 403, code: "PERMISSION_DENIED" });
    await expectStillPending(connection.id);
  });
});

/**
 * 接続先の取り下げを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1adminaccounts-connectionsaccountsconnectionid
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 */
describe("接続先の取り下げ", () => {
  it("その接続先のユーザー連携だけを削除し、秘密鍵を消し、評価の履歴は残す", async () => {
    const { browser, userId } = await signInAsAppAdmin();
    const connection = await createActiveConnection(browser);
    const other = await insertUser();
    await insertConnectionRow({
      id: "acon_other",
      displayName: "Other",
      status: "ACTIVE",
      createdAt: 0,
    });
    await insertAccountRow(userId, `accounts-${connection.id}`);
    await insertAccountRow(other, `accounts-${connection.id}`);
    await insertAccountRow(other, "accounts-acon_other");
    const criterionId = await insertEvaluationCriterion({ updatedByUserId: userId });
    const ledgerEntryId = await insertLedgerEntry({
      evaluationCriterionId: criterionId,
      userId: other,
      receiptAccountsOrigin: ORIGIN,
      receiptAccountsUserId: "accounts-user",
    });
    const logs = captureLogs();

    const response = await patchConnection(browser, connection.id, {
      status: "WITHDRAWN",
      expectedVersion: 2,
    });

    expect(response.status).toBe(200);
    const { data } = await response.json<{ data: AdminConnectionView }>();
    expect(data).toStrictEqual({
      ...connection,
      status: "WITHDRAWN",
      version: 3,
      updatedAt: expect.any(String),
      registration: null,
    });
    expect(await findConnectionRow(connection.id)).toEqual({
      status: "WITHDRAWN",
      clientId: CLIENT_ID,
      version: 3,
      signingCiphertext: null,
      dpopCiphertext: null,
    });
    expect(await countAccountsLinkRows()).toEqual({ "accounts-acon_other": 1 });
    const ledgerEntry = await env.DB.prepare("SELECT id FROM point_ledger_entry WHERE id = ?")
      .bind(ledgerEntryId)
      .first();
    expect(ledgerEntry).not.toBeNull();
    expect(logs.audits()).toEqual([
      expect.objectContaining({
        operation: "updateAccountsConnection",
        resourceType: "ACCOUNTS_CONNECTION",
        outcome: "SUCCESS",
        code: "ACCOUNTS_LINKS_RELEASED",
        releasedLinkCount: 2,
        previousStatus: "ACTIVE",
        nextStatus: "WITHDRAWN",
      }),
    ]);
    expect(JSON.stringify(logs.all())).not.toMatch(/acon_|accounts\.example\.com|points-client/);
  });

  it("登録待ちの接続先も取り下げられる", async () => {
    const { browser } = await signInAsAppAdmin();
    const connection = await createConnection(browser);

    const response = await patchConnection(browser, connection.id, {
      status: "WITHDRAWN",
      expectedVersion: 1,
    });

    expect(response.status).toBe(200);
    expect(await findConnectionRow(connection.id)).toEqual({
      status: "WITHDRAWN",
      clientId: null,
      version: 2,
      signingCiphertext: null,
      dpopCiphertext: null,
    });
  });

  it("取り下げ済みの接続先は、`version`より先に状態の409で拒否する", async () => {
    const { browser } = await signInAsAppAdmin();
    const connection = await createConnection(browser);
    await patchConnection(browser, connection.id, { status: "WITHDRAWN", expectedVersion: 1 });

    const response = await patchConnection(browser, connection.id, {
      status: "WITHDRAWN",
      expectedVersion: 1,
    });

    expect(await problemOf(response)).toMatchObject({
      status: 409,
      code: "ACCOUNTS_CONNECTION_WITHDRAWN",
    });
  });

  it("`expectedVersion`が現在の`version`と違えば、409で拒否し、何も変えない", async () => {
    const { browser, userId } = await signInAsAppAdmin();
    const connection = await createActiveConnection(browser);
    await insertAccountRow(userId, `accounts-${connection.id}`);

    const response = await patchConnection(browser, connection.id, {
      status: "WITHDRAWN",
      expectedVersion: 1,
    });

    expect(await problemOf(response)).toMatchObject({ status: 409, code: "VERSION_CONFLICT" });
    expect(await findConnectionRow(connection.id)).toMatchObject({ status: "ACTIVE", version: 2 });
    expect(await countAccountsLinkRows()).toMatchObject({ [`accounts-${connection.id}`]: 1 });
  });

  it("取り下げではClient IDを受け付けない", async () => {
    const { browser } = await signInAsAppAdmin();
    const connection = await createConnection(browser);

    const response = await patchConnection(browser, connection.id, {
      status: "WITHDRAWN",
      expectedVersion: 1,
      clientId: CLIENT_ID,
    });

    expect(await problemOf(response)).toMatchObject({
      status: 422,
      code: "VALIDATION_FAILED",
      errors: [expect.objectContaining({ field: "clientId" })],
    });
  });
});

/**
 * 接続先の一覧の取得を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1accounts-connections
 */
describe("接続先の一覧の取得", () => {
  beforeEach(async () => {
    await insertConnectionRow({ id: "acon_b", displayName: "B", status: "ACTIVE", createdAt: 2 });
    await insertConnectionRow({ id: "acon_a2", displayName: "A", status: "ACTIVE", createdAt: 3 });
    await insertConnectionRow({
      id: "acon_a1",
      displayName: "A",
      status: "WITHDRAWN",
      createdAt: 1,
    });
    await insertConnectionRow({
      id: "acon_c",
      displayName: "C",
      status: "PENDING_CLIENT_REGISTRATION",
      createdAt: 4,
    });
  });

  it("`appAdmin`以外には、利用可能な接続先だけを、Client IDと登録用の情報を省いて返す", async () => {
    const { browser } = await signInAsNewUser();

    const response = await queryConnections(browser);

    expect(response.status).toBe(200);
    const body = await response.json<{ data: unknown[]; meta: unknown }>();
    expect(body.data).toStrictEqual([
      {
        id: "acon_a2",
        origin: "https://acon_a2.example.com",
        displayName: "A",
        status: "ACTIVE",
        version: 1,
        createdAt: new Date(3).toISOString(),
        updatedAt: new Date(3).toISOString(),
      },
      expect.objectContaining({ id: "acon_b" }),
    ]);
    expect(Object.keys(body.data[1] as object)).not.toContain("clientId");
    expect(body.meta).toMatchObject({ page: 1, pageSize: 20, hasPrevious: false, hasNext: false });
  });

  it("`appAdmin`には、全状態を表示名・作成日時の順に、Client IDと登録用の情報を付けて返す", async () => {
    const { browser } = await signInAsAppAdmin();

    const response = await queryConnections(browser);

    const { data } = await response.json<{ data: AdminConnectionView[] }>();
    expect(data.map(({ id }) => id)).toEqual(["acon_a1", "acon_a2", "acon_b", "acon_c"]);
    expect(data[0]).toMatchObject({
      status: "WITHDRAWN",
      clientId: "client-acon_a1",
      registration: null,
    });
    expect(data[3]).toMatchObject({
      status: "PENDING_CLIENT_REGISTRATION",
      clientId: null,
      registration: {
        applicationName: "Freeism Points",
        applicationUrl: APP_ORIGIN,
        redirectUri: `${APP_ORIGIN}/api/auth/callback/accounts-acon_c`,
        jwks: { keys: [expect.objectContaining({ kid: "acon_c" })] },
      },
    });
  });

  it("状態で絞り込み、`appAdmin`以外には閲覧できる状態だけを返す", async () => {
    const admin = await signInAsAppAdmin();
    const user = await signInAsNewUser();
    const body = { status: ["PENDING_CLIENT_REGISTRATION", "WITHDRAWN"] };

    const adminResponse = await queryConnections(admin.browser, body);
    const userResponse = await queryConnections(user.browser, body);

    const adminData = (await adminResponse.json<{ data: { id: string }[] }>()).data;
    expect(adminData.map(({ id }) => id)).toEqual(["acon_a1", "acon_c"]);
    expect((await userResponse.json<{ data: unknown[] }>()).data).toEqual([]);
  });

  it("ページの件数と番号で、一覧の続きを返す", async () => {
    const { browser } = await signInAsAppAdmin();

    const first = await queryConnections(browser, { page: 1, pageSize: 3 });
    const second = await queryConnections(browser, { page: 2, pageSize: 3 });

    const firstBody = await first.json<{ data: { id: string }[]; meta: unknown }>();
    expect(firstBody.data.map(({ id }) => id)).toEqual(["acon_a1", "acon_a2", "acon_b"]);
    expect(firstBody.meta).toMatchObject({
      page: 1,
      pageSize: 3,
      hasPrevious: false,
      hasNext: true,
    });
    const secondBody = await second.json<{ data: { id: string }[]; meta: unknown }>();
    expect(secondBody.data.map(({ id }) => id)).toEqual(["acon_c"]);
    expect(secondBody.meta).toMatchObject({
      page: 2,
      pageSize: 3,
      hasPrevious: true,
      hasNext: false,
    });
  });

  it.each<[string, Record<string, unknown>]>([
    ["pageSizeが101", { pageSize: 101 }],
    ["pageSizeが0", { pageSize: 0 }],
    ["pageが0", { page: 0 }],
    ["statusが未知の値", { status: ["UNKNOWN"] }],
  ])("%sの場合は、422で拒否する", async (_, body) => {
    const { browser } = await signInAsNewUser();

    const response = await queryConnections(browser, body);

    expect(await problemOf(response)).toMatchObject({ status: 422, code: "VALIDATION_FAILED" });
  });

  it("未ログインでは、401で拒否する", async () => {
    const response = await queryConnections(createTestBrowser());

    expect(response.status).toBe(401);
  });
});
