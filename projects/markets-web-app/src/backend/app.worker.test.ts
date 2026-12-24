import { inspect } from "node:util";

import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createApp } from "./app.ts";
import { createSignedInUser } from "./test/support/auth.ts";

const ORIGIN = "http://localhost:3001";
const PROVIDERS_PATH = "/api/v1/points-providers";

const JSON_QUERY = {
  method: "QUERY",
  headers: { "Content-Type": "application/json" },
  body: "{}",
};

function send(path: string, init?: RequestInit) {
  return exports.default.fetch(new Request(`${ORIGIN}${path}`, init));
}

/** 1つの枠で`limit`回までを許す回数制限を使うアプリへ、要求を送る関数を作る。 */
function createLimitedClient(limit: number) {
  const counts = new Map<string, number>();
  const RATE_LIMITER: RateLimit = {
    limit: async ({ key }) => {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= limit };
    },
  };
  const app = createApp();
  return async (path: string, init?: RequestInit) =>
    app.request(`${ORIGIN}${path}`, init, { ...env, RATE_LIMITER });
}

/** 指定した形のSQLの実行だけが失敗する、D1を作る。 */
function createFailingDatabase(sqlPattern: RegExp): D1Database {
  const fail = () => Promise.reject(new Error("D1_ERROR: overloaded"));
  const failingStatement = { bind: () => ({ all: fail, first: fail, raw: fail, run: fail }) };
  return new Proxy(env.DB, {
    get: (database, property) => {
      if (property !== "prepare") return Reflect.get(database, property).bind(database);
      return (sql: string) => (sqlPattern.test(sql) ? failingStatement : database.prepare(sql));
    },
  });
}

/** 接続元IPを、認証の要求ヘッダーに加える。 */
function withIp(ip: string, headers?: HeadersInit) {
  const merged = new Headers(headers);
  merged.set("CF-Connecting-IP", ip);
  return merged;
}

describe("QUERY /api/v1/points-providers", () => {
  it("設定したPointsの接続先を、未ログインでも返す", async () => {
    const response = await send(PROVIDERS_PATH, JSON_QUERY);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: [
        {
          providerId: "points-local",
          providerDisplayName: "Points (local)",
          acceptsNewAuctions: true,
        },
      ],
      meta: { requestId: response.headers.get("X-Request-Id") },
    });
  });
});

describe("共通の応答ヘッダー", () => {
  it.each([
    [PROVIDERS_PATH, JSON_QUERY, 200],
    ["/api/v1/unknown", {}, 404],
    ["/api/unknown", {}, 404],
    ["/api/auth/get-session", {}, 200],
  ])("%sの応答に、保存の禁止とセキュリティヘッダーを付ける", async (path, init, status) => {
    const response = await send(path, init);
    expect(response.status).toBe(status);
    expect(Object.fromEntries(response.headers)).toMatchObject({
      "cache-control": "no-store",
      "content-security-policy":
        "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob:; font-src 'self'; connect-src 'self' wss://localhost:3001; " +
        "form-action 'self'; base-uri 'none'; object-src 'none'; frame-src 'none'; " +
        "frame-ancestors 'none'; manifest-src 'self'; worker-src 'none'; upgrade-insecure-requests",
      "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      "strict-transport-security": "max-age=15552000; includeSubDomains",
      "x-frame-options": "SAMEORIGIN",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "x-request-id": expect.stringMatching(/^req_/),
    });
  });
});

describe("経路とメソッドの照合", () => {
  it("登録のない経路は404、登録した経路の対応しないメソッドはAllowを付けた405で返す", async () => {
    const unknown = await send("/api/v1/unknown");
    expect(await unknown.json()).toMatchObject({ status: 404, code: "RESOURCE_NOT_FOUND" });
    const unsupported = await send(PROVIDERS_PATH);
    expect(unsupported.status).toBe(405);
    expect(unsupported.headers.get("Allow")).toBe("QUERY");
    expect(unsupported.headers.get("Content-Type")).toBe("application/problem+json");
    expect(await unsupported.json()).toMatchObject({ status: 405, code: "METHOD_NOT_ALLOWED" });
  });

  it("認証の標準APIの404は、Better Authの応答のまま返す", async () => {
    const response = await send("/api/auth/unknown");
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("RESOURCE_NOT_FOUND");
  });
});

describe("要求元の検査", () => {
  const formRequest = (headers: HeadersInit) => ({
    method: "QUERY",
    body: new URLSearchParams({ a: "1" }),
    headers,
  });

  it("他サイトのフォームからの要求を403で拒否する", async () => {
    const response = await send(PROVIDERS_PATH, formRequest({ Origin: "https://example.com" }));
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "REQUEST_ORIGIN_REJECTED" });
  });

  it.each<Record<string, string>>([{ Origin: ORIGIN }, { "Sec-Fetch-Site": "same-origin" }])(
    "同一originからの要求 %j は、次の検査へ進める",
    async (headers) => {
      const response = await send(PROVIDERS_PATH, formRequest(headers));
      expect(await response.json()).toMatchObject({ code: "CONTENT_TYPE_UNSUPPORTED" });
    },
  );
});

describe("共通枠の回数制限", () => {
  it("超えた要求を、待ち時間を付けた429で拒否する", async () => {
    const request = createLimitedClient(1);
    const init = { ...JSON_QUERY, headers: withIp("192.0.2.1", JSON_QUERY.headers) };
    expect((await request(PROVIDERS_PATH, init)).status).toBe(200);
    const response = await request(PROVIDERS_PATH, init);
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(await response.json()).toMatchObject({ code: "RATE_LIMITED" });
  });

  it("未ログインは接続元IP、ログイン中は本人ごとに数え、経路では分けない", async () => {
    const request = createLimitedClient(1);
    const [first, second] = await Promise.all([createSignedInUser(), createSignedInUser()]);
    const statusOf = async (path: string, headers: Headers) =>
      (await request(path, { headers })).status;
    // 登録のない経路も、数えた後に404を返す。
    expect(await statusOf("/api/v1/a", withIp("192.0.2.1"))).toBe(404);
    expect(await statusOf("/api/v1/b", withIp("192.0.2.1"))).toBe(429);
    expect(await statusOf("/api/v1/a", withIp("192.0.2.2"))).toBe(404);
    expect(await statusOf("/api/v1/a", withIp("192.0.2.1", first.headers))).toBe(404);
    expect(await statusOf("/api/v1/b", withIp("192.0.2.3", first.headers))).toBe(429);
    expect(await statusOf("/api/v1/a", withIp("192.0.2.1", second.headers))).toBe(404);
  });

  it("認証の標準APIは、連携の一覧・解除と管理の経路だけを数える", async () => {
    const request = createLimitedClient(0);
    const { headers } = await createSignedInUser();
    const statusOf = async (path: string) => (await request(path, { headers })).status;
    expect(await statusOf("/api/auth/list-accounts")).toBe(429);
    expect(await statusOf("/api/auth/unlink-account")).toBe(429);
    expect(await statusOf("/api/auth/admin/list-users")).toBe(429);
    expect(await statusOf("/api/auth/get-session")).toBe(200);
  });

  it("認証の標準APIも、同じIPの2人を本人ごとに数える", async () => {
    const request = createLimitedClient(1);
    const [first, second] = await Promise.all([createSignedInUser(), createSignedInUser()]);
    const statusOf = async (headers: Headers) =>
      (await request("/api/auth/list-accounts", { headers: withIp("192.0.2.1", headers) })).status;
    expect(await statusOf(first.headers)).toBe(200);
    expect(await statusOf(second.headers)).toBe(200);
    expect(await statusOf(first.headers)).toBe(429);
  });
});

describe("運用と監査のログ", () => {
  afterEach(() => vi.restoreAllMocks());

  /** 出力したログのうち、指定した出来事だけを返す関数を作る。 */
  function captureLogs(event: string) {
    const output = vi.spyOn(console, "info").mockImplementation(() => {});
    return () => output.mock.calls.map(([entry]) => entry).filter((entry) => entry.event === event);
  }

  it("Markets独自APIの操作を、operationIdで出力する", async () => {
    const readLogs = captureLogs("HTTP_REQUEST");
    await send(PROVIDERS_PATH, JSON_QUERY);
    expect(readLogs()).toMatchObject([{ operation: "listPointsProviders", outcome: "SUCCEEDED" }]);
  });

  it.each([
    [PROVIDERS_PATH, JSON_QUERY],
    ["/api/auth/get-session", {}],
    ["/api/auth/sign-out", { method: "POST", body: "{}" }],
    [
      "/api/auth/sign-in/social",
      { method: "POST", body: JSON.stringify({ provider: "google", callbackURL: "/" }) },
    ],
  ])("D1の失敗で%sが失敗したとき、原因を残し、SQLの値をログに出さない", async (path, init) => {
    const { headers } = await createSignedInUser();
    headers.set("Content-Type", "application/json");
    headers.set("Origin", ORIGIN);
    const outputs = (["log", "info", "warn", "error"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );

    await createApp().request(
      `${ORIGIN}${path}`,
      { ...init, headers },
      { ...env, DB: createFailingDatabase(/"(session|verification)"/) },
    );

    const logs = outputs.flatMap((output) => output.mock.calls.flat());
    expect(logs).toContainEqual(
      expect.objectContaining({ level: "error", error: expect.stringMatching(/\n\s+at /) }),
    );
    expect(inspect(logs)).not.toMatch(/params:|Failed query/);
  });

  it("設定の誤りでアプリを組み立てられないときも、原因をログに出す", async () => {
    const output = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await createApp().request(`${ORIGIN}${PROVIDERS_PATH}`, JSON_QUERY, {
      ...env,
      POINTS_PROVIDERS: undefined,
    });
    expect(response.status).toBe(500);
    expect(output).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        event: "HTTP_REQUEST",
        error: expect.stringMatching(/^TypeError/),
      }),
    );
  });

  it.each([
    ["set-role", { role: "appAdmin" }, {}],
    ["ban-user", {}, { nextStatus: "BANNED" }],
    ["unban-user", {}, { nextStatus: "ACTIVE" }],
  ])("管理者の%sの成功と拒否を、対象の値を含めずに監査へ残す", async (operation, input, change) => {
    const admin = await createSignedInUser({ role: "appAdmin" });
    const target = await createSignedInUser();
    const readLogs = captureLogs("AUDIT");
    const requestAs = (headers: Headers) => {
      headers.set("Content-Type", "application/json");
      headers.set("Origin", ORIGIN);
      return send(`/api/auth/admin/${operation}`, {
        method: "POST",
        headers,
        body: JSON.stringify({ userId: target.userId, ...input }),
      });
    };

    const rejected = await requestAs(target.headers);
    const succeeded = await requestAs(admin.headers);
    const unauthenticated = await requestAs(new Headers());

    const common = {
      app: "markets",
      environment: "development",
      level: "info",
      event: "AUDIT",
      timestamp: expect.any(String),
      resourceType: "USER",
      operation,
    };
    expect([rejected.status, succeeded.status, unauthenticated.status]).toEqual([403, 200, 401]);
    expect(readLogs()).toEqual([
      {
        ...common,
        requestId: rejected.headers.get("X-Request-Id"),
        outcome: "REJECTED",
        code: expect.stringMatching(/^YOU_ARE_NOT_ALLOWED/),
      },
      {
        ...common,
        requestId: succeeded.headers.get("X-Request-Id"),
        outcome: "SUCCEEDED",
        ...change,
      },
      {
        ...common,
        requestId: unauthenticated.headers.get("X-Request-Id"),
        outcome: "REJECTED",
      },
    ]);
  });
});

describe("Better Authの回数制限", () => {
  it("所定の本文を保ち、待機秒数をRetry-Afterで返す", async () => {
    const signIn = () =>
      send("/api/auth/sign-in/social", {
        method: "POST",
        headers: withIp("192.0.2.9", { "Content-Type": "application/json", Origin: ORIGIN }),
        body: JSON.stringify({ provider: "google", callbackURL: "/", disableRedirect: true }),
      });
    let response = await signIn();
    for (let count = 0; count < 20 && response.status !== 429; count += 1)
      response = await signIn();
    expect(response.status).toBe(429);
    expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
    const body = await response.json<Record<string, unknown>>();
    expect(body).toHaveProperty("message");
    expect(body).not.toHaveProperty("requestId");
  });
});
