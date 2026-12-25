import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createUser } from "../../test/support/auth.ts";
import { pointsConnectionFactory } from "../../test/support/factories.ts";
import { useMockNetwork } from "../../test/support/login-providers.ts";
import { createPointsServer, problem } from "../../test/support/oauth-server.ts";
import { createAuth } from "../auth/auth.ts";
import { readPointsClients } from "../auth/oauth-client-config.ts";
import { createTokenCipher } from "../auth/token-cipher.ts";
import { account } from "../db/schema/auth.ts";
import { notification } from "../db/schema/notification.ts";
import { PointsApi } from "./points-api.ts";
import { PointsTokens } from "./points-tokens.ts";

/**
 * Points連携のトークンの更新と保存、確定失効の判定を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#トークンの保存と更新
 */

const db = drizzle(env.DB);
const cipher = createTokenCipher(createAuth(env));
const network = useMockNetwork();
const BALANCES_PATH = "/api/v1/me/point-balances";

afterEach(() => {
  vi.useRealTimers();
});

/** Pointsの代わりと、そのトークンを使う処理を用意する。 */
function setUp(database = env.DB) {
  const points = createPointsServer();
  network.use(...points.handlers);
  const tokens = new PointsTokens(drizzle(database), readPointsClients(env), cipher);
  return { points, tokens, api: new PointsApi(tokens) };
}

/** Points連携を作る。Access Tokenは、既定では期限が切れている。 */
async function createConnection({
  isExpired = true,
  ...overrides
}: { isExpired?: boolean; refreshToken?: string; updatedAt?: Date } = {}) {
  const { id: userId } = await createUser();
  return pointsConnectionFactory.create({
    userId,
    accessToken: await cipher.encrypt("saved-access"),
    refreshToken: await cipher.encrypt("saved-refresh"),
    accessTokenExpiresAt: new Date(Date.now() + (isExpired ? -1000 : 600_000)),
    ...overrides,
  });
}

type Connection = Awaited<ReturnType<typeof createConnection>>;

/** 連携の現在の行を、トークンを復号して読む。 */
async function readTokens({ id }: Connection) {
  const row = (await db.select().from(account).where(eq(account.id, id)).get())!;
  return {
    accessToken: row.accessToken && (await cipher.decrypt(row.accessToken)),
    refreshToken: row.refreshToken && (await cipher.decrypt(row.refreshToken)),
  };
}

/** ほかの処理が更新か再認可で、トークンを置き換えた状態にする。 */
async function replaceTokens({ id }: Connection) {
  await db
    .update(account)
    .set({
      accessToken: await cipher.encrypt("other-access"),
      refreshToken: await cipher.encrypt("other-refresh"),
    })
    .where(eq(account.id, id));
}

async function listNotifications({ userId }: Connection) {
  return db.select().from(notification).where(eq(notification.recipientUserId, userId));
}

const SAVED_TOKENS = { accessToken: "saved-access", refreshToken: "saved-refresh" };
const DELETED_TOKENS = { accessToken: null, refreshToken: null };
const invalidGrant = () => HttpResponse.json({ error: "invalid_grant" }, { status: 400 });

describe("Access Tokenの更新", () => {
  it("期限内のAccess Tokenは、更新せずに使う", async () => {
    const { points, tokens } = setUp();
    const connection = await createConnection({ isExpired: false });

    expect(await tokens.get(connection.id)).toMatchObject({
      outcome: "AVAILABLE",
      token: { accessToken: "saved-access" },
    });
    expect(points.tokenRequests).toEqual([]);
  });

  it("期限が切れたら、連携と同じscopeとリソースで更新し、暗号化して置き換える", async () => {
    const { points, tokens } = setUp();
    const connection = await createConnection();

    const result = await tokens.get(connection.id);

    expect(points.tokenRequests.map((request) => Object.fromEntries(request))).toMatchObject([
      {
        grant_type: "refresh_token",
        refresh_token: "saved-refresh",
        scope: "openid offline_access points:read points:edit",
        resource: "http://localhost:3000/api/v1",
      },
    ]);
    const [issued] = points.issued;
    expect(result).toMatchObject({
      outcome: "AVAILABLE",
      token: { accessToken: issued!.accessToken },
    });
    expect(await readTokens(connection)).toEqual(issued);
    const row = await db.select().from(account).where(eq(account.id, connection.id)).get();
    expect(row!.accessToken).not.toBe(issued!.accessToken);
    expect(row!.refreshToken).not.toBe(issued!.refreshToken);
    // 置き換えた後は、期限内のトークンとして使う。
    expect(await tokens.get(connection.id)).toEqual(result);
    expect(points.tokenRequests).toHaveLength(1);
  });

  it("応答を受け取れなければ、同じ内容で送り直す", async () => {
    const { points, tokens } = setUp();
    const connection = await createConnection();
    points.interceptTokenRequest = () =>
      points.tokenRequests.length === 1 ? HttpResponse.error() : undefined;

    expect(await tokens.get(connection.id)).toMatchObject({ outcome: "AVAILABLE" });

    const [first, second] = points.tokenRequests.map((request) => {
      // client assertionは、送信のたびに作り直す。
      const { client_assertion: _, ...parameters } = Object.fromEntries(request);
      return parameters;
    });
    expect(second).toEqual(first);
    expect(await readTokens(connection)).toEqual(points.issued.at(-1));
  });

  it("新しいトークンを保存できなければ、同じ内容で送り直して保存する", async () => {
    let failures = 1;
    const unstableDatabase = new Proxy(env.DB, {
      get: (database, property) => {
        if (property !== "prepare") return Reflect.get(database, property).bind(database);
        return (query: string) => {
          if (query.startsWith('update "account"') && failures-- > 0) throw new Error("D1_ERROR");
          return database.prepare(query);
        };
      },
    });
    const { points, tokens } = setUp(unstableDatabase);
    const connection = await createConnection();

    expect(await tokens.get(connection.id)).toMatchObject({ outcome: "AVAILABLE" });

    expect(points.tokenRequests.map((request) => request.get("refresh_token"))).toEqual([
      "saved-refresh",
      "saved-refresh",
    ]);
    expect(await readTokens(connection)).toEqual(points.issued.at(-1));
  });

  it("最初の送信から30秒を過ぎたら送り直さず、次の機会に保存済みのRefresh Tokenで更新する", async () => {
    const { points, tokens } = setUp();
    const connection = await createConnection();
    vi.useFakeTimers({ toFake: ["Date"] });
    points.interceptTokenRequest = () => {
      vi.setSystemTime(Date.now() + 30_000);
      return HttpResponse.error();
    };

    expect(await tokens.get(connection.id)).toMatchObject({ outcome: "UNAVAILABLE" });
    expect(points.tokenRequests).toHaveLength(1);
    expect(await readTokens(connection)).toEqual(SAVED_TOKENS);

    points.interceptTokenRequest = () => undefined;
    expect(await tokens.get(connection.id)).toMatchObject({ outcome: "AVAILABLE" });
  });

  it("更新の間に解除されたら、トークンを書き戻さず、解除済みとして扱う", async () => {
    const { points, tokens } = setUp();
    const connection = await createConnection();
    points.interceptTokenRequest = async () => {
      await db.update(account).set(DELETED_TOKENS).where(eq(account.id, connection.id));
      return undefined;
    };

    expect(await tokens.get(connection.id)).toEqual({ outcome: "LINK_REQUIRED" });
    expect(points.tokenRequests).toHaveLength(1);
    expect(await readTokens(connection)).toEqual(DELETED_TOKENS);
    expect(await listNotifications(connection)).toEqual([]);
  });

  it.each([
    ["更新できた", () => undefined],
    ["invalid_grantになった", invalidGrant],
  ])(
    "更新の間にほかの処理がトークンを置き換えたら、%sときも、置き換わったトークンを使う",
    async (_, respond) => {
      const { points, tokens } = setUp();
      const connection = await createConnection();
      points.interceptTokenRequest = async () => {
        await replaceTokens(connection);
        return respond();
      };

      expect(await tokens.get(connection.id)).toMatchObject({
        outcome: "AVAILABLE",
        token: { accessToken: "other-access" },
      });
      expect(points.tokenRequests).toHaveLength(1);
      expect(await readTokens(connection)).toEqual({
        accessToken: "other-access",
        refreshToken: "other-refresh",
      });
      expect(await listNotifications(connection)).toEqual([]);
    },
  );
});

describe("確定失効の判定", () => {
  // Pointsは、先に届いた要求の応答を保存し終えるまで、同じRefresh Tokenの要求を拒否する。
  it("同時の更新の片方だけがinvalid_grantなら、連携を保ち、もう片方が得たトークンを使う", async () => {
    const { points, tokens } = setUp();
    const connection = await createConnection();
    points.interceptTokenRequest = async () => {
      const order = points.tokenRequests.length;
      if (order === 2) return invalidGrant();
      if (order === 1) await scheduler.wait(100);
      return undefined;
    };

    const results = await Promise.all([tokens.get(connection.id), tokens.get(connection.id)]);

    const [saved] = points.issued;
    expect(results).toMatchObject([
      { outcome: "AVAILABLE", token: { accessToken: saved!.accessToken } },
      { outcome: "AVAILABLE", token: { accessToken: saved!.accessToken } },
    ]);
    expect(await readTokens(connection)).toEqual(saved);
    expect(await listNotifications(connection)).toEqual([]);
  });

  // 90日を過ぎると、暗号化に使った前の鍵も設定から外れうる。
  it("90日間更新していない連携は、復号も更新もせずに確定失効とする", async () => {
    const { points, tokens } = setUp();
    const connection = await createConnection({
      refreshToken: "$ba$9$retired",
      updatedAt: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000),
    });

    expect(await tokens.get(connection.id)).toEqual({ outcome: "LINK_REQUIRED" });
    expect(points.tokenRequests).toEqual([]);
    expect(await readTokens(connection)).toEqual(DELETED_TOKENS);
    expect(await listNotifications(connection)).toHaveLength(1);
  });

  it("更新がinvalid_grantなら、トークンを削除し、本人へ1件だけ知らせる", async () => {
    const { points, tokens } = setUp();
    const connection = await createConnection();
    points.interceptTokenRequest = invalidGrant;

    const results = await Promise.all([tokens.get(connection.id), tokens.get(connection.id)]);

    expect(results).toEqual([{ outcome: "LINK_REQUIRED" }, { outcome: "LINK_REQUIRED" }]);
    expect(await readTokens(connection)).toEqual(DELETED_TOKENS);
    expect(await listNotifications(connection)).toEqual([
      {
        id: expect.any(String),
        recipientUserId: connection.userId,
        notificationType: "POINTS_REAUTH_REQUIRED",
        announcementId: null,
        target: { pointsConnectionId: connection.id },
        readAt: null,
        createdAt: expect.any(Date),
      },
    ]);
  });

  it.each([
    ["429", () => HttpResponse.json({}, { status: 429, headers: { "Retry-After": "7" } }), "7"],
    [
      "Better Authの429",
      () => HttpResponse.json({}, { status: 429, headers: { "X-Retry-After": "7" } }),
      "7",
    ],
    ["500", () => new HttpResponse(null, { status: 500 }), undefined],
    [
      "invalid_client",
      () => HttpResponse.json({ error: "invalid_client" }, { status: 401 }),
      undefined,
    ],
    ["通信の失敗", () => HttpResponse.error(), undefined],
  ])("更新が%sなら、トークンを保持し、一時的な障害とする", async (_, respond, retryAfter) => {
    const { points, tokens } = setUp();
    const connection = await createConnection();
    points.interceptTokenRequest = respond;

    const result = await tokens.get(connection.id);

    expect(result.outcome).toBe("UNAVAILABLE");
    expect("retryAfter" in result ? result.retryAfter : undefined).toBe(retryAfter);
    expect(await readTokens(connection)).toEqual(SAVED_TOKENS);
    expect(await listNotifications(connection)).toEqual([]);
  });

  it("接続先が別のoriginのエンドポイントを示したら、Refresh Tokenを送らない", async () => {
    const { points, tokens } = setUp();
    const connection = await createConnection();
    const sentTo: string[] = [];
    network.use(
      http.get(`${points.origin}/.well-known/openid-configuration`, () =>
        HttpResponse.json({ ...points.metadata, token_endpoint: "https://other.example/token" }),
      ),
      http.post("https://other.example/token", ({ request }) => {
        sentTo.push(request.url);
        return invalidGrant();
      }),
    );

    expect(await tokens.get(connection.id)).toMatchObject({ outcome: "UNAVAILABLE" });
    expect(sentTo).toEqual([]);
    expect(await readTokens(connection)).toEqual(SAVED_TOKENS);
  });

  it.each(["ACCOUNT_CLOSED", "INSUFFICIENT_SCOPE"])(
    "資源APIの403 %sは、更新せずに確定失効とする",
    async (code) => {
      const { points, api } = setUp();
      const connection = await createConnection({ isExpired: false });
      network.use(points.resource("QUERY", BALANCES_PATH, () => problem(403, code)));

      expect(await api.listBalances(connection.id)).toEqual({ outcome: "LINK_REQUIRED" });
      expect(points.tokenRequests).toEqual([]);
      expect(await readTokens(connection)).toEqual(DELETED_TOKENS);
      expect(await listNotifications(connection)).toHaveLength(1);
    },
  );

  it("資源APIの401 INVALID_ACCESS_TOKENは、1回更新して送り直す", async () => {
    const { points, api } = setUp();
    const connection = await createConnection({ isExpired: false });
    network.use(
      points.resource("QUERY", BALANCES_PATH, ({ accessToken }) =>
        accessToken === points.issued.at(-1)?.accessToken
          ? HttpResponse.json({ data: [], meta: { requestId: "req_points" } })
          : problem(401, "INVALID_ACCESS_TOKEN"),
      ),
    );

    expect(await api.listBalances(connection.id)).toEqual({ outcome: "SUCCEEDED", data: [] });
    expect(points.tokenRequests).toHaveLength(1);
    expect(await listNotifications(connection)).toEqual([]);
  });

  it("拒否されたトークンをほかの処理が置き換えていたら、更新せずに置き換わったトークンで送り直す", async () => {
    const { points, api } = setUp();
    const connection = await createConnection({ isExpired: false });
    network.use(
      points.resource("QUERY", BALANCES_PATH, async ({ accessToken }) => {
        if (accessToken === "other-access") {
          return HttpResponse.json({ data: [], meta: { requestId: "req_points" } });
        }
        await replaceTokens(connection);
        return problem(401, "INVALID_ACCESS_TOKEN");
      }),
    );

    expect(await api.listBalances(connection.id)).toEqual({ outcome: "SUCCEEDED", data: [] });
    expect(points.tokenRequests).toEqual([]);
  });

  it("401の後の更新がinvalid_grantなら、確定失効とする", async () => {
    const { points, api } = setUp();
    const connection = await createConnection({ isExpired: false });
    points.interceptTokenRequest = invalidGrant;
    network.use(
      points.resource("QUERY", BALANCES_PATH, () => problem(401, "INVALID_ACCESS_TOKEN")),
    );

    expect(await api.listBalances(connection.id)).toEqual({ outcome: "LINK_REQUIRED" });
    expect(await readTokens(connection)).toEqual(DELETED_TOKENS);
  });

  it("401の後の更新が一時的な障害なら、トークンを保持する", async () => {
    const { points, api } = setUp();
    const connection = await createConnection({ isExpired: false });
    points.interceptTokenRequest = () => new HttpResponse(null, { status: 503 });
    network.use(
      points.resource("QUERY", BALANCES_PATH, () => problem(401, "INVALID_ACCESS_TOKEN")),
    );

    expect(await api.listBalances(connection.id)).toMatchObject({ outcome: "UNAVAILABLE" });
    expect(await readTokens(connection)).toEqual(SAVED_TOKENS);
  });

  it("更新したAccess Tokenも同じ理由で拒否されたら、確定失効とする", async () => {
    const { points, api } = setUp();
    const connection = await createConnection({ isExpired: false });
    network.use(
      points.resource("QUERY", BALANCES_PATH, () => problem(401, "INVALID_ACCESS_TOKEN")),
    );

    expect(await api.listBalances(connection.id)).toEqual({ outcome: "LINK_REQUIRED" });
    expect(points.tokenRequests).toHaveLength(1);
    expect(await readTokens(connection)).toEqual(DELETED_TOKENS);
    expect(await listNotifications(connection)).toHaveLength(1);
  });

  it.each([
    ["429", () => problem(429, "RATE_LIMITED", { "Retry-After": "30" }), "30"],
    ["503", () => problem(503, "DEPENDENCY_UNAVAILABLE", { "Retry-After": "5" }), "5"],
    ["通信の失敗", () => HttpResponse.error(), undefined],
    ["JSONでない応答", () => new HttpResponse("<html>"), undefined],
    ["契約と違う本文", () => HttpResponse.json({ data: [{ balance: 1 }] }), undefined],
  ])("資源APIの%sは、トークンを保持し、一時的な障害とする", async (_, respond, retryAfter) => {
    const { points, api } = setUp();
    const connection = await createConnection({ isExpired: false });
    network.use(points.resource("QUERY", BALANCES_PATH, respond));

    const result = await api.listBalances(connection.id);

    expect(result.outcome).toBe("UNAVAILABLE");
    expect("retryAfter" in result ? result.retryAfter : undefined).toBe(retryAfter);
    expect(await readTokens(connection)).toEqual(SAVED_TOKENS);
    expect(await listNotifications(connection)).toEqual([]);
  });

  it("設定から消えた接続先の連携は、トークンを保持し、一時的な障害とする", async () => {
    const connection = await createConnection();
    const tokens = new PointsTokens(db, [], cipher);

    expect(await tokens.get(connection.id)).toEqual({ outcome: "UNAVAILABLE" });
    expect(await readTokens(connection)).toEqual(SAVED_TOKENS);
  });
});
