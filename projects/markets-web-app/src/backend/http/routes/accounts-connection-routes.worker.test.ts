import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { HttpResponse } from "msw";
import { nanoid } from "nanoid";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { account } from "../../infrastructure/db/schema/auth.ts";
import { createSignedInUser } from "../../test/support/auth.ts";
import { pointsConnectionFactory } from "../../test/support/factories.ts";
import { useMockNetwork } from "../../test/support/login-providers.ts";
import { createAccountsServer } from "../../test/support/oauth-server.ts";

/**
 * 本人のAccounts連携のAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts連携の画面とapi
 */

const db = drizzle(env.DB);
const network = useMockNetwork();
const CONNECTIONS_PATH = "/api/v1/me/accounts-connections";

const SAVED_ACCOUNT = {
  service: "qiita",
  accountName: "before",
  url: "https://qiita.com/before",
  verifiedAt: "2026-08-01T00:00:00.000Z",
};

afterEach(() => vi.restoreAllMocks());

function send(method: "QUERY" | "POST", path: string, headers?: Headers) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Origin", env.APP_ORIGIN);
  requestHeaders.set("Content-Type", "application/json");
  return exports.default.fetch(
    new Request(`${env.APP_ORIGIN}${path}`, { method, headers: requestHeaders, body: "{}" }),
  );
}

/** Accounts連携の行を作る。`verifiedAccounts`を省くと、未取得とする。 */
function createConnection(
  userId: string,
  { verifiedAccounts, ...overrides }: { verifiedAccounts?: object[]; createdAt?: Date } = {},
) {
  return pointsConnectionFactory.create({
    userId,
    providerId: "accounts",
    accountId: `ausr_${nanoid()}`,
    accessToken: null,
    refreshToken: null,
    scope: null,
    verifiedAccounts: verifiedAccounts && JSON.stringify(verifiedAccounts),
    ...overrides,
  });
}

/** ログイン済みの本人と、外部アカウントを取得済みのAccounts連携を作る。 */
async function createLinkedUser() {
  const { userId, headers } = await createSignedInUser();
  const connection = await createConnection(userId, { verifiedAccounts: [SAVED_ACCOUNT] });
  return { userId, headers, connection, refreshPath: refreshPathOf(connection.id) };
}

function refreshPathOf(connectionId: string) {
  return `${CONNECTIONS_PATH}/${connectionId}/refreshes`;
}

/** 本人の連携の一覧から、表示する外部アカウントを読む。 */
async function listVerifiedAccounts(headers: Headers) {
  const response = await send("QUERY", CONNECTIONS_PATH, headers);
  const { data } = await response.json<{ data: { verifiedAccounts: unknown }[] }>();
  return data.map(({ verifiedAccounts }) => verifiedAccounts);
}

/** Accountsの一覧の応答を置き換える。 */
function mockExternalAccounts(respond: (accountsUserId: string) => Response | Promise<Response>) {
  const accounts = createAccountsServer();
  network.use(
    ...accounts.handlers,
    accounts.resource("QUERY", "/api/v1/external-accounts", ({ body }) =>
      respond((body as { accountsUserId: string }).accountsUserId),
    ),
  );
}

/** GitHubのアカウント1件を提供中の、Accountsの応答を作る。 */
function provideGitHub(accountsUserId: string, username: string) {
  const identifiers = [
    { type: "provider_username", provider: "github", username },
    { type: "url", url: `https://github.com/${username}` },
  ];
  return HttpResponse.json({
    accountsOrigin: env.ACCOUNTS_ORIGIN,
    accountsUserId,
    externalAccounts: [
      {
        service: "github",
        displayName: null,
        identifiers,
        linkedAt: "2026-09-01T00:00:00.000Z",
        verificationStatus: "verified",
        verifications: [
          {
            method: "oauth",
            identifiers,
            verifiedAt: "2026-09-01T00:00:00.000Z",
            checkedAt: "2026-09-01T00:00:00.000Z",
            result: "verified",
            evidenceUrl: null,
          },
        ],
      },
    ],
  });
}

describe("listAccountsConnections", () => {
  it("本人のAccounts連携だけを、未取得と0件を区別して、連携した順に返す", async () => {
    const { userId, headers, connection } = await createLinkedUser();
    const [empty, unfetched] = await Promise.all([
      createConnection(userId, { verifiedAccounts: [], createdAt: new Date(Date.now() + 1000) }),
      createConnection(userId, { createdAt: new Date(Date.now() + 2000) }),
      pointsConnectionFactory.create({ userId }),
      createLinkedUser(),
    ]);

    const response = await send("QUERY", CONNECTIONS_PATH, headers);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: [
        {
          accountsConnectionId: connection.id,
          accountsUserId: connection.accountId,
          verifiedAccounts: [SAVED_ACCOUNT],
        },
        {
          accountsConnectionId: empty.id,
          accountsUserId: empty.accountId,
          verifiedAccounts: [],
        },
        {
          accountsConnectionId: unfetched.id,
          accountsUserId: unfetched.accountId,
          verifiedAccounts: null,
        },
      ],
      meta: { requestId: response.headers.get("X-Request-Id") },
    });
  });
});

describe("refreshAccountsConnection", () => {
  it("取得した一覧で選んだ連携だけを置き換え、一覧と同じ形で返す", async () => {
    const { userId, headers, connection, refreshPath } = await createLinkedUser();
    await createConnection(userId, { createdAt: new Date(Date.now() + 1000) });
    mockExternalAccounts((accountsUserId) => {
      expect(accountsUserId).toBe(connection.accountId);
      return provideGitHub(accountsUserId, "alice");
    });

    const response = await send("POST", refreshPath, headers);

    const verifiedAccounts = [
      {
        service: "github",
        accountName: "alice",
        url: "https://github.com/alice",
        verifiedAt: "2026-09-01T00:00:00.000Z",
      },
    ];
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: {
        accountsConnectionId: connection.id,
        accountsUserId: connection.accountId,
        verifiedAccounts,
      },
      meta: { requestId: response.headers.get("X-Request-Id") },
    });
    expect(await listVerifiedAccounts(headers)).toEqual([verifiedAccounts, null]);
  });

  it("提供中の外部アカウントがなければ、空の一覧で置き換える", async () => {
    const { headers, refreshPath } = await createLinkedUser();
    mockExternalAccounts(() =>
      HttpResponse.json(
        { errors: [{ code: "NOT_FOUND", message: "The user was not found.", path: null }] },
        { status: 404 },
      ),
    );

    const response = await send("POST", refreshPath, headers);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { verifiedAccounts: [] } });
    expect(await listVerifiedAccounts(headers)).toEqual([[]]);
  });

  it("取得できなければ、保存済みを残し、待ち時間を引き継いだ503を返す", async () => {
    const { headers, refreshPath } = await createLinkedUser();
    mockExternalAccounts(() =>
      HttpResponse.json(
        { errors: [{ code: "RATE_LIMITED", message: "Too many requests.", path: null }] },
        { status: 429, headers: { "Retry-After": "60" } },
      ),
    );
    const output = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await send("POST", refreshPath, headers);

    expect(response.status).toBe(503);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(await response.json()).toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
    expect(output).toHaveBeenCalledWith(
      expect.objectContaining({
        error: expect.stringMatching(/^ExternalServiceError 429 RATE_LIMITED\n/),
      }),
    );
    expect(await listVerifiedAccounts(headers)).toEqual([[SAVED_ACCOUNT]]);
  });

  it("契約と違う応答でも保存済みを残し、値を含めずに原因をログへ残す", async () => {
    const { headers, refreshPath } = await createLinkedUser();
    mockExternalAccounts(() => HttpResponse.json({ externalAccounts: ["secret-value"] }));
    const output = vi.spyOn(console, "error").mockImplementation(() => {});

    expect((await send("POST", refreshPath, headers)).status).toBe(503);

    expect(await listVerifiedAccounts(headers)).toEqual([[SAVED_ACCOUNT]]);
    expect(output).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "refreshAccountsConnection",
        code: "DEPENDENCY_UNAVAILABLE",
        error: expect.stringMatching(/^ValiError/),
      }),
    );
    expect(JSON.stringify(output.mock.calls)).not.toContain("secret-value");
  });

  it("取得の間に解除された連携は、作り直さずに404を返す", async () => {
    const { headers, connection, refreshPath } = await createLinkedUser();
    mockExternalAccounts(async (accountsUserId) => {
      await db.delete(account).where(eq(account.id, connection.id));
      return provideGitHub(accountsUserId, "alice");
    });

    const response = await send("POST", refreshPath, headers);

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    expect(await listVerifiedAccounts(headers)).toEqual([]);
  });

  it("ほかの人の連携・Points連携・存在しない連携には、取得せずに404を返す", async () => {
    const { userId, headers } = await createSignedInUser();
    const other = await createLinkedUser();
    const points = await pointsConnectionFactory.create({ userId });
    mockExternalAccounts((accountsUserId) => provideGitHub(accountsUserId, "alice"));

    for (const id of [other.connection.id, points.id, "unknown"]) {
      const response = await send("POST", refreshPathOf(id), headers);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    }
    expect(await listVerifiedAccounts(other.headers)).toEqual([[SAVED_ACCOUNT]]);
  });
});

describe("本人認証", () => {
  it("未ログインには401、退会済みの本人には403 ACCOUNT_CLOSEDを返す", async () => {
    const { connection } = await createLinkedUser();
    const closed = await createSignedInUser({ profileStatus: "CLOSED" });

    for (const [method, path] of [
      ["QUERY", CONNECTIONS_PATH],
      ["POST", refreshPathOf(connection.id)],
    ] as const) {
      expect((await send(method, path)).status).toBe(401);
      const response = await send(method, path, closed.headers);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ code: "ACCOUNT_CLOSED" });
    }
  });
});
