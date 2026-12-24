import { env } from "cloudflare:workers";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vite-plus/test";

import { useMockNetwork } from "../../test/support/login-providers.ts";
import { createAccountsServer } from "../../test/support/oauth-server.ts";
import { readAccountsClient } from "../auth/oauth-client-config.ts";
import { AccountsApi } from "./accounts-api.ts";

/**
 * Accountsからの外部アカウントの取得と、応答ごとの扱いを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accountsとの連携と取得
 */

const network = useMockNetwork();
const api = new AccountsApi(readAccountsClient(env));

/** Accountsの代わりを用意し、外部アカウントの一覧の応答を置き換える。 */
function startAccounts(
  respond: Parameters<ReturnType<typeof createAccountsServer>["resource"]>[2] = () =>
    HttpResponse.error(),
) {
  const accounts = createAccountsServer();
  network.use(
    ...accounts.handlers,
    accounts.resource("QUERY", "/api/v1/external-accounts", respond),
  );
  return accounts;
}

/** Accountsの一覧の成功の応答を作る。 */
function listResponse(externalAccounts: unknown) {
  return HttpResponse.json({
    accountsOrigin: env.ACCOUNTS_ORIGIN,
    accountsUserId: "ausr_1",
    externalAccounts,
  });
}

/** Accountsの応答の、証明1件を作る。 */
function verification(method: string, verifiedAt: string | null) {
  return {
    method,
    identifiers: [],
    verifiedAt,
    checkedAt: "2026-12-01T00:00:00.000Z",
    result: verifiedAt ? "verified" : "not_verified",
    evidenceUrl: null,
  };
}

/** Accountsの応答の、外部アカウント1件を作る。 */
function externalAccount(overrides: object = {}) {
  return {
    service: "github",
    displayName: "Alice",
    identifiers: [
      { type: "provider_account", provider: "github", accountId: "123456789" },
      { type: "provider_username", provider: "github", username: "alice" },
      { type: "url", url: "https://github.com/alice" },
      { type: "url", url: "https://gist.github.com/alice" },
    ],
    linkedAt: "2026-09-01T00:00:00.000Z",
    verificationStatus: "verified",
    verifications: [verification("oauth", "2026-09-01T00:00:00.000Z")],
    ...overrides,
  };
}

const WEB_PAGE = {
  service: null,
  displayName: null,
  identifiers: [{ type: "url", url: "https://blog.example/" }],
};

describe("取得の要求", () => {
  it("クライアント自身のAccess Tokenを取得し、対象のAccountsユーザーを本文で指定する", async () => {
    let received: unknown;
    const accounts = startAccounts((request) => {
      received = request;
      return listResponse([]);
    });

    await api.listVerifiedAccounts("ausr_1");

    expect(Object.fromEntries(accounts.tokenRequests[0]!)).toMatchObject({
      grant_type: "client_credentials",
      scope: "identities:read",
      resource: `${env.ACCOUNTS_ORIGIN}/api/v1`,
    });
    expect(received).toEqual({
      accessToken: accounts.issued[0]!.accessToken,
      body: { accountsUserId: "ausr_1" },
    });
  });
});

describe("200の応答", () => {
  // Accountsの1件には、URLの転送先を変えるなどで、別のサービスのユーザー名も入りうる。
  it("別のサービスのユーザー名を、外部アカウントのユーザー名にしない", async () => {
    const otherServiceName = {
      type: "provider_username",
      provider: "qiita",
      username: "famous-dev",
    };
    startAccounts(() =>
      listResponse([
        externalAccount({
          identifiers: [
            otherServiceName,
            { type: "provider_username", provider: "github", username: "alice" },
          ],
        }),
        externalAccount({ identifiers: [otherServiceName] }),
      ]),
    );

    expect(await api.listVerifiedAccounts("ausr_1")).toMatchObject({
      verifiedAccounts: [
        { service: "github", accountName: "alice" },
        { service: "github", accountName: null },
      ],
    });
  });

  it("外部アカウントごとに、表示に使う項目だけを取り出す", async () => {
    startAccounts(() =>
      listResponse([
        externalAccount({
          verifications: [
            verification("oauth", "2026-09-03T00:00:00.000Z"),
            verification("bidirectional_link", "2026-09-01T09:00:00+09:00"),
            verification("dns_txt", null),
          ],
        }),
        // ユーザー名とURLを返さないサービス。
        externalAccount({
          service: "google",
          identifiers: [{ type: "provider_account", provider: "google", accountId: "987" }],
        }),
        externalAccount({
          ...WEB_PAGE,
          verifications: [
            verification("bidirectional_link", "2026-09-01T00:00:00.000Z"),
            verification("dns_txt", "2026-09-02T00:00:00.000Z"),
          ],
        }),
      ]),
    );

    expect(await api.listVerifiedAccounts("ausr_1")).toEqual({
      outcome: "SUCCEEDED",
      verifiedAccounts: [
        {
          service: "github",
          accountName: "alice",
          url: "https://github.com/alice",
          verifiedAt: "2026-09-01T00:00:00.000Z",
        },
        {
          service: "google",
          accountName: null,
          url: null,
          verifiedAt: "2026-09-01T00:00:00.000Z",
        },
        {
          service: null,
          accountName: null,
          url: "https://blog.example/",
          verifiedAt: "2026-09-01T00:00:00.000Z",
        },
      ],
    });
  });

  it("リンクだけで証明したものは、ユーザー名があれば取り込み、なければ除く", async () => {
    const link = verification("bidirectional_link", "2026-09-01T00:00:00.000Z");
    startAccounts(() =>
      listResponse([
        externalAccount({ verifications: [link] }),
        externalAccount({ ...WEB_PAGE, verifications: [link] }),
        // 成功していない証明は、所有の根拠に数えない。
        externalAccount({ ...WEB_PAGE, verifications: [link, verification("dns_txt", null)] }),
      ]),
    );

    expect(await api.listVerifiedAccounts("ausr_1")).toMatchObject({
      outcome: "SUCCEEDED",
      verifiedAccounts: [{ accountName: "alice" }],
    });
  });

  it.each([
    ["JSONではない本文", () => new HttpResponse("<html></html>")],
    ["一覧のない本文", () => HttpResponse.json({ data: [] })],
    ["項目の欠けた要素を含む一覧", () => listResponse([externalAccount(), WEB_PAGE])],
    [
      "知らない証明方法を含む一覧",
      () =>
        listResponse([
          externalAccount({ verifications: [verification("email", "2026-09-01T00:00:00.000Z")] }),
        ]),
    ],
  ])("契約と違う%sは、取得できなかったものとする", async (_, respond) => {
    startAccounts(respond);

    expect(await api.listVerifiedAccounts("ausr_1")).toMatchObject({
      outcome: "UNAVAILABLE",
      cause: expect.any(Error),
    });
  });
});

it("404は、提供中の外部アカウントがないものとする", async () => {
  startAccounts(() => errorResponse(404, "NOT_FOUND"));

  expect(await api.listVerifiedAccounts("ausr_1")).toEqual({
    outcome: "SUCCEEDED",
    verifiedAccounts: [],
  });
});

describe("そのほかの応答と通信の失敗", () => {
  it.each([
    [400, "INVALID_VALUE"],
    [401, "UNAUTHORIZED"],
    [403, "INSUFFICIENT_SCOPE"],
    [500, "INTERNAL_ERROR"],
  ])("%d %sは、取得できなかったものとする", async (status, code) => {
    startAccounts(() => errorResponse(status, code));

    expect(await api.listVerifiedAccounts("ausr_1")).toMatchObject({ outcome: "UNAVAILABLE" });
  });

  it("回数制限の429では、待ち時間も返す", async () => {
    startAccounts(() => errorResponse(429, "RATE_LIMITED", { "Retry-After": "60" }));

    expect(await api.listVerifiedAccounts("ausr_1")).toMatchObject({
      outcome: "UNAVAILABLE",
      retryAfter: "60",
    });
  });

  it("Access Tokenの要求を拒否されたら、待ち時間と原因を返す", async () => {
    const accounts = startAccounts();
    accounts.interceptTokenRequest = () =>
      HttpResponse.json(
        { error: "temporarily_unavailable" },
        { status: 503, headers: { "Retry-After": "30" } },
      );

    expect(await api.listVerifiedAccounts("ausr_1")).toEqual({
      outcome: "UNAVAILABLE",
      retryAfter: "30",
      cause: expect.any(Error),
    });
  });

  // Accounts全体が404を返す状態を、提供中の外部アカウントがないことと取り違えない。
  it.each(["/.well-known/openid-configuration", "/api/auth/oauth2/token"])(
    "%sの404は、取得できなかったものとする",
    async (path) => {
      startAccounts();
      network.use(
        http.all(`${env.ACCOUNTS_ORIGIN}${path}`, () => new HttpResponse(null, { status: 404 })),
      );

      expect(await api.listVerifiedAccounts("ausr_1")).toMatchObject({ outcome: "UNAVAILABLE" });
    },
  );
});

/** Accountsの資源APIの失敗の応答を作る。 */
function errorResponse(status: number, code: string, headers?: Record<string, string>) {
  return HttpResponse.json({ errors: [{ code, message: code, path: null }] }, { status, headers });
}
