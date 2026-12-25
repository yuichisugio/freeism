import { env } from "cloudflare:workers";
import { delay, HttpResponse, http } from "msw";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import type { AccountsIdentifier } from "../../domain/recipients/accounts-identity";
import { resolveRecipientIdentities } from "../../domain/recipients/resolve-recipient-identities";
import {
  createFakeAccounts,
  type FakeAccounts,
  openIdConfigurationOf,
  protectedResourceMetadataOf,
} from "../../test/support/fake-accounts";
import { outboundNetwork } from "../../test/support/outbound-network";
import type {
  AccountsConnectionSecret,
  AccountsGateway,
} from "../../usecases/ports/accounts-gateway";
import type { LogEntry, LogWriter } from "../../usecases/ports/log-writer";
import { createHttpAccountsGateway } from "./http-accounts-gateway";

const ORIGIN = "https://accounts.example.com";
const CLIENT_ID = "points-client";
const CONNECTION_ID = "acon_test";

let fake: FakeAccounts;
let logWriter: RecordingLogWriter;
let gateway: AccountsGateway;

beforeEach(() => {
  fake = createFakeAccounts(ORIGIN);
  logWriter = new RecordingLogWriter();
  gateway = createHttpAccountsGateway(env, { logWriter, logContext: { environment: "local" } });
});

/**
 * 接続先の鍵を作り、そのClient IDと署名用の公開鍵をテスト用のAccountsへ登録する。
 */
async function registerConnection(): Promise<AccountsConnectionSecret> {
  const keys = await gateway.createConnectionKeys(CONNECTION_ID);
  fake.registerClient(CLIENT_ID, keys.signingPublicJwk);
  return { id: CONNECTION_ID, origin: ORIGIN, clientId: CLIENT_ID, ...keys };
}

/**
 * URLの識別子を、指定した数だけ作る。
 */
function urlIdentifiers(count: number): AccountsIdentifier[] {
  return Array.from({ length: count }, (_, index) => ({
    type: "url",
    url: `https://example.org/${index}`,
  }));
}

/**
 * 照合の失敗を、構造化ログへ識別子・originを含めずに書いたことを確かめる。
 */
function expectFailureLogged(operation: string, code: string): void {
  expect(logWriter.entries).toEqual([
    {
      level: "warn",
      event: "ACCOUNTS_REQUEST_FAILED",
      environment: "local",
      operation,
      outcome: "FAILED",
      code,
    },
  ]);
}

/**
 * Accountsとの通信を、HTTPのAccountsの偽物（msw）へ置き換えて確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#直接評価の登録時の照合
 */
describe("Accountsとの通信", () => {
  // --------------------------------------------------
  // メタデータ
  // --------------------------------------------------

  describe("メタデータの検証", () => {
    it("Pointsが使う機能に対応していれば成功する", async () => {
      await expect(gateway.verifyDiscovery(ORIGIN)).resolves.toBeUndefined();
      expect(logWriter.entries).toEqual([]);
    });

    it.each<[string, Record<string, unknown>]>([
      ["issuerがoriginと異なる", { issuer: "https://other.example.com" }],
      ["jwks_uriがない", { jwks_uri: undefined }],
      ["token endpointが別のoriginにある", { token_endpoint: "https://other.example.com/token" }],
      [
        "private_key_jwtに対応しない",
        { token_endpoint_auth_methods_supported: ["client_secret_basic"] },
      ],
      [
        "client assertionのEdDSAに対応しない",
        { token_endpoint_auth_signing_alg_values_supported: ["ES256"] },
      ],
      ["DPoPのEdDSAに対応しない", { dpop_signing_alg_values_supported: ["ES256"] }],
      ["PKCE S256に対応しない", { code_challenge_methods_supported: ["plain"] }],
      ["openidに対応しない", { scopes_supported: ["identities:read"] }],
      ["identities:readに対応しない", { scopes_supported: ["openid"] }],
      ["認可応答のissに対応しない", { authorization_response_iss_parameter_supported: false }],
    ])("OpenID Providerのメタデータの%s場合は失敗する", async (_, patch) => {
      outboundNetwork.use(
        http.get(`${ORIGIN}/.well-known/openid-configuration`, () =>
          HttpResponse.json({ ...openIdConfigurationOf(ORIGIN), ...patch }),
        ),
      );

      await expect(gateway.verifyDiscovery(ORIGIN)).rejects.toMatchObject({
        reason: "DISCOVERY_INVALID",
      });
      expectFailureLogged("verifyAccountsDiscovery", "DISCOVERY_INVALID");
    });

    it.each<[string, Record<string, unknown>]>([
      ["resourceが照合APIと異なる", { resource: `${ORIGIN}/api/v2` }],
      ["認可サーバーにoriginを含まない", { authorization_servers: ["https://other.example.com"] }],
      ["identities:readに対応しない", { scopes_supported: [] }],
      ["DPoPに結び付いたトークンを求めない", { dpop_bound_access_tokens_required: false }],
    ])("資源メタデータの%s場合は失敗する", async (_, patch) => {
      outboundNetwork.use(
        http.get(`${ORIGIN}/.well-known/oauth-protected-resource/api/v1`, () =>
          HttpResponse.json({ ...protectedResourceMetadataOf(ORIGIN), ...patch }),
        ),
      );

      await expect(gateway.verifyDiscovery(ORIGIN)).rejects.toMatchObject({
        reason: "DISCOVERY_INVALID",
      });
    });

    it.each<[string, () => Response, string]>([
      ["404", () => new HttpResponse(null, { status: 404 }), "DISCOVERY_INVALID"],
      ["JSONでない応答", () => new HttpResponse("<html>", { status: 200 }), "DISCOVERY_INVALID"],
      ["503", () => new HttpResponse(null, { status: 503 }), "UNAVAILABLE"],
      ["通信失敗", () => HttpResponse.error(), "UNAVAILABLE"],
    ])("メタデータの取得が%sなら、%sで失敗する", async (_, respond, reason) => {
      outboundNetwork.use(http.get(`${ORIGIN}/.well-known/openid-configuration`, respond));

      await expect(gateway.verifyDiscovery(ORIGIN)).rejects.toMatchObject({ reason });
    });
  });

  // --------------------------------------------------
  // Client Credentials
  // --------------------------------------------------

  describe("Client Credentialsの確認", () => {
    it("登録した鍵でclient assertionとDPoP proofを作り、Access Tokenを取得できる", async () => {
      const connection = await registerConnection();

      await expect(gateway.verifyClient(connection)).resolves.toBeUndefined();
      expect(fake.tokenRequestCount).toBe(1);
    });

    it("Accountsに登録していないクライアントは、認証の拒否として失敗する", async () => {
      const connection = await registerConnection();

      await expect(
        gateway.verifyClient({ ...connection, clientId: "unregistered-client" }),
      ).rejects.toMatchObject({ reason: "CLIENT_REJECTED" });
      expectFailureLogged("verifyAccountsClient", "CLIENT_REJECTED");
    });

    it.each(["invalid_client", "unauthorized_client", "invalid_scope", "invalid_target"])(
      "token endpointの%sは、認証の拒否として失敗する",
      async (error) => {
        const connection = await registerConnection();
        outboundNetwork.use(
          http.post(fake.tokenEndpoint, () => HttpResponse.json({ error }, { status: 400 })),
        );

        await expect(gateway.verifyClient(connection)).rejects.toMatchObject({
          reason: "CLIENT_REJECTED",
        });
      },
    );

    it.each<[string, () => Response, string, string | null]>([
      [
        "429",
        () => new HttpResponse(null, { status: 429, headers: { "Retry-After": "60" } }),
        "UNAVAILABLE",
        "60",
      ],
      ["500", () => new HttpResponse(null, { status: 500 }), "UNAVAILABLE", null],
      ["通信失敗", () => HttpResponse.error(), "UNAVAILABLE", null],
      [
        "DPoPに結び付いていないトークン",
        () => HttpResponse.json({ access_token: "token", token_type: "Bearer", expires_in: 900 }),
        "INVALID_RESPONSE",
        null,
      ],
      [
        "JSONでない応答",
        () => new HttpResponse("<html>", { status: 200 }),
        "INVALID_RESPONSE",
        null,
      ],
    ])("token endpointの応答が%sなら、%sで失敗する", async (_, respond, reason, retryAfter) => {
      const connection = await registerConnection();
      outboundNetwork.use(http.post(fake.tokenEndpoint, respond));

      await expect(gateway.verifyClient(connection)).rejects.toMatchObject({ reason, retryAfter });
    });

    it("DPoP-Nonceを求められたら、受け取ったnonceで1回だけ送り直す", async () => {
      const connection = await registerConnection();
      fake.requireDpopNonce("token-nonce");

      await expect(gateway.verifyClient(connection)).resolves.toBeUndefined();
      expect(fake.tokenRequestCount).toBe(2);
    });
  });

  // --------------------------------------------------
  // 照合
  // --------------------------------------------------

  describe("識別子の照合", () => {
    it("入力の順に照合結果を返し、同じ照合の中ではAccess Tokenを使い回す", async () => {
      const connection = await registerConnection();
      fake.setResolve((identifier) =>
        (identifier as { url?: string }).url === "https://example.org/1"
          ? { status: "matched", accountsUserId: "user-1" }
          : { status: "no_match" },
      );
      const resolver = gateway.openSession(connection);

      await expect(resolver.resolve(urlIdentifiers(1_000))).resolves.toHaveLength(1_000);
      await expect(resolver.resolve(urlIdentifiers(2))).resolves.toEqual([
        { status: "NO_MATCH" },
        { status: "MATCHED", accountsUserId: "user-1" },
      ]);
      expect(fake.tokenRequestCount).toBe(1);
      expect(fake.resolveRequests.map((identifiers) => identifiers.length)).toEqual([1_000, 2]);
    });

    it("個別の照合結果を含む400では、受付できない入力の結果を返す", async () => {
      const connection = await registerConnection();
      fake.setResolve((identifier) =>
        (identifier as { url?: string }).url === "https://example.org/0"
          ? { status: "invalid_input" }
          : { status: "no_match" },
      );

      await expect(gateway.openSession(connection).resolve(urlIdentifiers(2))).resolves.toEqual([
        { status: "INVALID_INPUT" },
        { status: "NO_MATCH" },
      ]);
    });

    it("1,000件を超える宛先は、照合の計画が分けた要求で問い合わせる", async () => {
      const connection = await registerConnection();

      await resolveRecipientIdentities(
        Array.from({ length: 1_005 }, (_, index) => ({
          index,
          recipient: { type: "URL", profileUrls: [`https://example.org/${index}`] },
        })),
        [connection],
        (target) => gateway.openSession(target),
      );

      expect(fake.resolveRequests.map((identifiers) => identifiers.length)).toEqual([1_000, 5]);
      expect(fake.tokenRequestCount).toBe(1);
    });

    it("DPoP-Nonceを求められたら、受け取ったnonceで1回だけ送り直す", async () => {
      const connection = await registerConnection();
      const resolver = gateway.openSession(connection);
      await resolver.resolve(urlIdentifiers(1));
      fake.requireDpopNonce("resource-nonce");

      await expect(resolver.resolve(urlIdentifiers(1))).resolves.toEqual([{ status: "NO_MATCH" }]);
      expect(fake.resolveRequests).toHaveLength(2);
    });

    it("Accountsがクライアントの認証を拒否したら、CLIENT_UNAUTHORIZEDで失敗する", async () => {
      const connection = await registerConnection();

      await expect(
        gateway
          .openSession({ ...connection, clientId: "unregistered-client" })
          .resolve(urlIdentifiers(1)),
      ).rejects.toMatchObject({ reason: "CLIENT_UNAUTHORIZED" });
      expectFailureLogged("resolveAccountsIdentities", "CLIENT_UNAUTHORIZED");
    });

    it.each<[string, () => Response, string, string | null]>([
      [
        "401",
        () =>
          HttpResponse.json(
            { errors: [{ code: "UNAUTHORIZED", message: "unauthorized", path: null }] },
            { status: 401, headers: { "WWW-Authenticate": 'DPoP error="invalid_token"' } },
          ),
        "CLIENT_UNAUTHORIZED",
        null,
      ],
      ["403", () => new HttpResponse(null, { status: 403 }), "CLIENT_UNAUTHORIZED", null],
      [
        "429",
        () => new HttpResponse(null, { status: 429, headers: { "Retry-After": "60" } }),
        "UNAVAILABLE",
        "60",
      ],
      ["500", () => new HttpResponse(null, { status: 500 }), "UNAVAILABLE", null],
      [
        "要求全体の400",
        () =>
          HttpResponse.json(
            { errors: [{ code: "INVALID_VALUE", message: "invalid", path: ["identifiers"] }] },
            { status: 400 },
          ),
        "UNAVAILABLE",
        null,
      ],
      ["413", () => new HttpResponse(null, { status: 413 }), "UNAVAILABLE", null],
      ["415", () => new HttpResponse(null, { status: 415 }), "UNAVAILABLE", null],
      ["通信失敗", () => HttpResponse.error(), "UNAVAILABLE", null],
      [
        "JSONでない200",
        () => new HttpResponse("<html>", { status: 200 }),
        "INVALID_RESPONSE",
        null,
      ],
      [
        "別のoriginの結果",
        () => HttpResponse.json({ accountsOrigin: "https://other.example.com", results: [] }),
        "INVALID_RESPONSE",
        null,
      ],
      [
        "件数が入力と異なる結果",
        () => HttpResponse.json({ accountsOrigin: ORIGIN, results: [] }),
        "INVALID_RESPONSE",
        null,
      ],
      [
        "位置が入力と異なる結果",
        () =>
          HttpResponse.json({
            accountsOrigin: ORIGIN,
            results: [
              { index: 1, identifier: {}, status: "no_match", accountsUserId: null, errors: [] },
            ],
          }),
        "INVALID_RESPONSE",
        null,
      ],
      [
        "ユーザーIDのない照合成立",
        () =>
          HttpResponse.json({
            accountsOrigin: ORIGIN,
            results: [
              { index: 0, identifier: {}, status: "matched", accountsUserId: null, errors: [] },
            ],
          }),
        "INVALID_RESPONSE",
        null,
      ],
    ])("照合APIの応答が%sなら、%sで失敗する", async (_, respond, reason, retryAfter) => {
      const connection = await registerConnection();
      outboundNetwork.use(http.all(fake.resolveEndpoint, respond));

      await expect(
        gateway.openSession(connection).resolve(urlIdentifiers(1)),
      ).rejects.toMatchObject({ reason, retryAfter });
    });

    it("1回の要求が上限時間を超えたら、TIMEOUTで失敗する", async () => {
      const connection = await registerConnection();
      const shortGateway = createHttpAccountsGateway(
        env,
        { logWriter, logContext: { environment: "local" } },
        { requestTimeoutMs: 50 },
      );
      outboundNetwork.use(
        http.all(fake.resolveEndpoint, async () => {
          await delay("infinite");
          return new HttpResponse(null, { status: 500 });
        }),
      );

      await expect(
        shortGateway.openSession(connection).resolve(urlIdentifiers(1)),
      ).rejects.toMatchObject({ reason: "TIMEOUT" });
      expectFailureLogged("resolveAccountsIdentities", "TIMEOUT");
    });
  });

  // --------------------------------------------------
  // 外部アカウント一覧
  // --------------------------------------------------

  describe("外部アカウント一覧の取得", () => {
    it("契約の項目だけを残した一覧を返し、照合と同じ要求の中ではAccess Tokenを使い回す", async () => {
      const connection = await registerConnection();
      fake.setExternalAccounts("user-1", [
        {
          ...PROVIDED_ACCOUNT,
          email: "alice@example.com",
          verifications: [{ ...PROVIDED_ACCOUNT.verifications[0], failureCode: null }],
        },
      ]);
      const session = gateway.openSession(connection);

      await session.resolve(urlIdentifiers(1));
      await expect(session.listExternalAccounts("user-1")).resolves.toEqual([PROVIDED_ACCOUNT]);
      expect(fake.tokenRequestCount).toBe(1);
      expect(fake.externalAccountsRequests).toEqual(["user-1"]);
    });

    it.each<[string, unknown[] | null]>([
      ["提供中の外部アカウントが0件", []],
      ["対象のユーザーがいないか提供中でない404", null],
    ])("%sなら、空の一覧を返す", async (_, externalAccounts) => {
      const connection = await registerConnection();
      fake.setExternalAccounts("user-1", externalAccounts);

      await expect(gateway.openSession(connection).listExternalAccounts("user-1")).resolves.toEqual(
        [],
      );
      expect(logWriter.entries).toEqual([]);
    });

    it("DPoP-Nonceを求められたら、受け取ったnonceで1回だけ送り直す", async () => {
      const connection = await registerConnection();
      fake.setExternalAccounts("user-1", [PROVIDED_ACCOUNT]);
      const session = gateway.openSession(connection);
      await session.resolve(urlIdentifiers(1));
      fake.requireDpopNonce("resource-nonce");

      await expect(session.listExternalAccounts("user-1")).resolves.toEqual([PROVIDED_ACCOUNT]);
    });

    it.each<[number, string, string | null]>([
      [401, "CLIENT_UNAUTHORIZED", null],
      [403, "CLIENT_UNAUTHORIZED", null],
      [429, "UNAVAILABLE", "60"],
      [500, "UNAVAILABLE", null],
      [503, "UNAVAILABLE", null],
      [400, "UNAVAILABLE", null],
      [413, "UNAVAILABLE", null],
      [415, "UNAVAILABLE", null],
      [405, "INVALID_RESPONSE", null],
    ])("一覧取得APIの応答が%iなら、%sで失敗する", async (status, reason, retryAfter) => {
      const connection = await registerConnection();
      fake.failExternalAccounts(status);

      await expect(
        gateway.openSession(connection).listExternalAccounts("user-1"),
      ).rejects.toMatchObject({ reason, retryAfter });
      expectFailureLogged("listAccountsExternalAccounts", reason);
    });

    it.each<[string, () => Response, string]>([
      ["JSONでない200", () => new HttpResponse("<html>", { status: 200 }), "INVALID_RESPONSE"],
      [
        "契約と型が違う外部アカウント",
        () =>
          HttpResponse.json({
            accountsOrigin: ORIGIN,
            accountsUserId: "user-1",
            externalAccounts: [{ ...PROVIDED_ACCOUNT, verificationStatus: "pending" }],
          }),
        "INVALID_RESPONSE",
      ],
      [
        "別のoriginの一覧",
        () =>
          HttpResponse.json({
            accountsOrigin: "https://other.example.com",
            accountsUserId: "user-1",
            externalAccounts: [],
          }),
        "INVALID_RESPONSE",
      ],
      [
        "別のユーザーの一覧",
        () =>
          HttpResponse.json({
            accountsOrigin: ORIGIN,
            accountsUserId: "user-2",
            externalAccounts: [],
          }),
        "INVALID_RESPONSE",
      ],
      ["通信失敗", () => HttpResponse.error(), "UNAVAILABLE"],
    ])("一覧取得APIの応答が%sなら、%sで失敗する", async (_, respond, reason) => {
      const connection = await registerConnection();
      outboundNetwork.use(http.all(fake.externalAccountsEndpoint, respond));

      await expect(
        gateway.openSession(connection).listExternalAccounts("user-1"),
      ).rejects.toMatchObject({ reason });
    });

    it("1回の要求が上限時間を超えたら、TIMEOUTで失敗する", async () => {
      const connection = await registerConnection();
      const shortGateway = createHttpAccountsGateway(
        env,
        { logWriter, logContext: { environment: "local" } },
        { requestTimeoutMs: 50 },
      );
      outboundNetwork.use(
        http.all(fake.externalAccountsEndpoint, async () => {
          await delay("infinite");
          return new HttpResponse(null, { status: 500 });
        }),
      );

      await expect(
        shortGateway.openSession(connection).listExternalAccounts("user-1"),
      ).rejects.toMatchObject({ reason: "TIMEOUT" });
      expectFailureLogged("listAccountsExternalAccounts", "TIMEOUT");
    });
  });
});

/**
 * Accountsの契約の項目だけを持つ、提供中の外部アカウント。
 */
const PROVIDED_ACCOUNT = {
  service: "github",
  displayName: "Alice",
  identifiers: [
    { type: "provider_account", provider: "github", accountId: "123456789" },
    { type: "provider_username", provider: "github", username: "alice" },
    { type: "url", url: "https://github.com/alice" },
  ],
  linkedAt: "2026-09-01T00:00:00Z",
  verificationStatus: "verified",
  verifications: [
    {
      method: "oauth",
      identifiers: [{ type: "provider_account", provider: "github", accountId: "123456789" }],
      verifiedAt: "2026-09-01T00:00:00Z",
      checkedAt: "2026-09-01T00:00:00Z",
      result: "verified",
      evidenceUrl: null,
    },
  ],
} as const;

// --------------------------------------------------

/**
 * 書いた構造化ログを記録する。
 */
class RecordingLogWriter implements LogWriter {
  readonly entries: LogEntry[] = [];

  write(entry: LogEntry): void {
    this.entries.push(entry);
  }

  audit(): void {}
}
