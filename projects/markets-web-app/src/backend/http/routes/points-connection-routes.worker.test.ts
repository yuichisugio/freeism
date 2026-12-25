import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { delay, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createApp } from "../../app.ts";
import { account } from "../../infrastructure/db/schema/auth.ts";
import { createSignedInUser } from "../../test/support/auth.ts";
import {
  auctionFactory,
  bidFactory,
  pointsConnectionFactory,
  settlementFactory,
} from "../../test/support/factories.ts";
import { useMockNetwork } from "../../test/support/login-providers.ts";
import { createPointsServer, problem } from "../../test/support/oauth-server.ts";

/**
 * 本人のPoints連携のAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携と残高のapi
 */

const db = drizzle(env.DB);
const network = useMockNetwork();
const CONNECTIONS_PATH = "/api/v1/me/points-connections";

afterEach(() => vi.restoreAllMocks());

function send(method: string, path: string, headers?: Headers, body?: object) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Origin", env.APP_ORIGIN);
  if (body) requestHeaders.set("Content-Type", "application/json");
  return exports.default.fetch(
    new Request(`${env.APP_ORIGIN}${path}`, {
      method,
      headers: requestHeaders,
      body: body && JSON.stringify(body),
    }),
  );
}

/** ログイン済みの本人と、有効なPoints連携を作る。 */
async function createLinkedUser() {
  const { userId, headers } = await createSignedInUser();
  const connection = await createConnection(userId);
  return { userId, headers, connection, path: `${CONNECTIONS_PATH}/${connection.id}` };
}

function createConnection(userId: string, overrides: Partial<typeof account.$inferInsert> = {}) {
  return pointsConnectionFactory.create({
    userId,
    accessTokenExpiresAt: new Date(Date.now() + 600_000),
    ...overrides,
  });
}

async function isLinked(connectionId: string) {
  const row = await db.select().from(account).where(eq(account.id, connectionId)).get();
  return { accessToken: row!.accessToken !== null, refreshToken: row!.refreshToken !== null };
}

describe("listPointsConnections", () => {
  it("本人のPoints連携だけを、解除済みと設定から消えた接続先も含めて返す", async () => {
    const { userId, headers, connection } = await createLinkedUser();
    const [unlinked, removed] = await Promise.all([
      createConnection(userId, {
        accessToken: null,
        refreshToken: null,
        createdAt: new Date(Date.now() + 1000),
      }),
      createConnection(userId, {
        providerId: "points-removed",
        createdAt: new Date(Date.now() + 2000),
      }),
      createConnection(userId, { providerId: "accounts" }),
      createLinkedUser(),
    ]);

    const response = await send("QUERY", CONNECTIONS_PATH, headers, {});

    expect(response.status).toBe(200);
    const [local] = env.POINTS_PROVIDERS;
    const common = { providerId: "points-local", providerDisplayName: local!.displayName };
    expect(await response.json()).toEqual({
      data: [
        {
          ...common,
          pointsConnectionId: connection.id,
          pointsUserId: connection.accountId,
          isActive: true,
        },
        {
          ...common,
          pointsConnectionId: unlinked.id,
          pointsUserId: unlinked.accountId,
          isActive: false,
        },
        {
          providerId: "points-removed",
          providerDisplayName: "points-removed",
          pointsConnectionId: removed.id,
          pointsUserId: removed.accountId,
          isActive: true,
        },
      ],
      meta: { requestId: response.headers.get("X-Request-Id") },
    });
  });
});

describe("deletePointsConnection", () => {
  it("トークンだけを削除し、連携の行を残す。解除済みでも成功する", async () => {
    const { headers, connection, path } = await createLinkedUser();

    for (let count = 0; count < 2; count += 1) {
      const response = await send("DELETE", path, headers);
      expect(response.status).toBe(204);
      expect(await response.text()).toBe("");
    }

    expect(await isLinked(connection.id)).toEqual({ accessToken: false, refreshToken: false });
  });

  it("入札中のオークションと未確定の精算があれば、該当するIDを付けて拒否する", async () => {
    const { userId, headers, connection, path } = await createLinkedUser();
    const other = await createLinkedUser();
    const createAuction = () => auctionFactory.create({ sellerUserId: other.userId });
    const [open, closing, buyNow, settled, unrelated] = await Promise.all([
      createAuction(),
      createAuction(),
      createAuction(),
      createAuction(),
      createAuction(),
    ]);
    const otherConnection = await createConnection(userId);
    for (const [auction, { id: pointsConnectionId }] of [
      [open, connection],
      [open, connection],
      [closing, connection],
      [settled, connection],
      // 同じ本人の、別の名義の入札。
      [unrelated, otherConnection],
    ] as const) {
      await bidFactory.create({ auctionId: auction.id, pointsConnectionId });
    }
    for (const { id } of [closing, settled]) {
      await env.DB.prepare("UPDATE auction SET status = 'CLOSING' WHERE id = ?").bind(id).run();
    }
    await settlementFactory.create({ auctionId: closing.id });
    await settlementFactory.create({ auctionId: settled.id, status: "SETTLED" });
    await settlementFactory.create({
      auctionId: buyNow.id,
      pointsConnectionId: connection.id,
      quantity: 1,
    });
    // 結果が確定した即時購入は、解除を妨げない。
    await settlementFactory.create({
      auctionId: settled.id,
      pointsConnectionId: connection.id,
      quantity: 1,
      status: "SETTLED",
    });

    const response = await send("DELETE", path, headers);

    expect(response.status).toBe(409);
    const { code, auctionIds } = await response.json<{ code: string; auctionIds: string[] }>();
    expect(code).toBe("POINTS_UNLINK_BLOCKED");
    expect(auctionIds.sort()).toEqual([open.id, closing.id, buyNow.id].sort());
    expect(await isLinked(connection.id)).toEqual({ accessToken: true, refreshToken: true });
  });
});

describe("listPointsBalances", () => {
  it("Pointsの残高をそのまま返す", async () => {
    const { headers, path } = await createLinkedUser();
    const points = createPointsServer();
    const balances = [
      {
        evaluationCriterionId: "criterion-1",
        name: "貢献",
        status: "INACTIVE",
        minimumUnit: "0.01",
        balance: "-12345678901234567890.1234",
      },
    ];
    network.use(
      points.resource("QUERY", "/api/v1/me/point-balances", ({ body }) => {
        expect(body).toEqual({});
        return HttpResponse.json({ data: balances, meta: { requestId: "req_points" } });
      }),
    );

    const response = await send("QUERY", `${path}/balances`, headers, {});

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: balances,
      meta: { requestId: response.headers.get("X-Request-Id") },
    });
  });

  it("Pointsから取得できなければ、待ち時間を引き継いだ503を返し、原因だけをログに残す", async () => {
    const { headers, path } = await createLinkedUser();
    const points = createPointsServer();
    network.use(
      points.resource("QUERY", "/api/v1/me/point-balances", () =>
        problem(429, "RATE_LIMITED", { "Retry-After": "12" }),
      ),
    );

    const output = vi.spyOn(console, "error").mockImplementation(() => {});

    const limited = await send("QUERY", `${path}/balances`, headers, {});

    expect(limited.status).toBe(503);
    expect(limited.headers.get("Retry-After")).toBe("12");
    expect(await limited.json()).toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
    expect(output).toHaveBeenLastCalledWith(
      expect.objectContaining({
        correlationId: "req_points",
        code: "DEPENDENCY_UNAVAILABLE",
        error: expect.stringMatching(/^ExternalServiceError 429 RATE_LIMITED\n/),
      }),
    );

    network.use(points.resource("QUERY", "/api/v1/me/point-balances", () => HttpResponse.error()));
    expect((await send("QUERY", `${path}/balances`, headers, {})).status).toBe(503);
    expect(output).toHaveBeenCalledWith(
      expect.objectContaining({
        operation: "listPointsBalances",
        code: "DEPENDENCY_UNAVAILABLE",
        error: expect.stringMatching(/^TypeError/),
      }),
    );
    expect(JSON.stringify(output.mock.calls)).not.toContain("encrypted-access-token");
  });

  it("応答が遅ければ、待機時間の上限で503を返す", async () => {
    const { headers, path } = await createLinkedUser();
    const points = createPointsServer();
    network.use(
      points.resource("QUERY", "/api/v1/me/point-balances", async () => {
        await delay("infinite");
        return HttpResponse.error();
      }),
    );

    const response = await send("QUERY", `${path}/balances`, headers, {});

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });
  }, 20_000);
});

it("利用者が接続を切っても、始めたトークンの更新を保存し終える", async () => {
  const { headers, connection } = await createLinkedUser();
  await db
    .update(account)
    .set({ accessTokenExpiresAt: new Date(0) })
    .where(eq(account.id, connection.id));
  const points = createPointsServer();
  const requested = Promise.withResolvers<void>();
  points.interceptTokenRequest = async () => {
    requested.resolve();
    await delay(50);
    return undefined;
  };
  network.use(
    ...points.handlers,
    points.resource("QUERY", "/api/v1/me/point-balances", () => HttpResponse.error()),
  );
  headers.set("Content-Type", "application/json");
  headers.set("Origin", env.APP_ORIGIN);
  const context = createExecutionContext();

  // 応答を待たずに、`waitUntil()`へ渡した処理だけを待つ。
  void createApp().request(
    `${env.APP_ORIGIN}${CONNECTIONS_PATH}/${connection.id}/balances`,
    { method: "QUERY", headers, body: "{}" },
    env,
    context,
  );
  await requested.promise;
  await waitOnExecutionContext(context);

  const row = await db.select().from(account).where(eq(account.id, connection.id)).get();
  expect(row!.accessTokenExpiresAt!.getTime()).toBeGreaterThan(Date.now());
});

describe("searchPointsItems", () => {
  const item = {
    type: "EVALUATION_CRITERION",
    id: "criterion-1",
    name: "貢献",
    isPublic: false,
    status: "ACTIVE",
    editable: true,
    description: "説明",
    createdAt: "2026-07-11T12:00:00.000Z",
    minimumUnit: "1",
    transferEnabled: true,
    exchangeEnabled: false,
    buyNowEnabled: true,
    autoDistributionMode: "OWN_SHARE",
  };

  /** 検索の応答を置き換え、Pointsが受け取った条件を返す関数を作る。 */
  function mockSearch(meta: { page: number; hasPrevious: boolean; hasNext: boolean }) {
    let received: unknown;
    network.use(
      createPointsServer().resource("QUERY", "/api/v1/search", ({ body }) => {
        received = body;
        return HttpResponse.json({
          data: [item],
          meta: { requestId: "req_points", pageSize: 20, ...meta },
        });
      }),
    );
    return () => received;
  }

  it("前後の空白を除いた検索語で、有効なパッケージと評価軸だけを検索する", async () => {
    const { headers, path } = await createLinkedUser();
    const meta = { page: 2, hasPrevious: true, hasNext: true };
    const readReceived = mockSearch(meta);

    const response = await send("QUERY", `${path}/search`, headers, { q: "  貢献 ", page: 2 });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      data: [item],
      meta: { requestId: response.headers.get("X-Request-Id"), pageSize: 20, ...meta },
    });
    expect(readReceived()).toEqual({
      q: "貢献",
      page: 2,
      types: ["POINT_PACKAGE", "EVALUATION_CRITERION"],
      statusFilter: "ACTIVE",
      pageSize: 20,
    });
  });

  it("条件を省くと、検索語なしで1ページ目を検索する", async () => {
    const { headers, path } = await createLinkedUser();
    const readReceived = mockSearch({ page: 1, hasPrevious: false, hasNext: false });

    expect((await send("QUERY", `${path}/search`, headers, {})).status).toBe(200);
    expect(readReceived()).toMatchObject({ page: 1 });
    expect(readReceived()).not.toHaveProperty("q");
  });

  it("100文字の検索語を受け付け、101文字を拒否する", async () => {
    const { headers, path } = await createLinkedUser();
    mockSearch({ page: 1, hasPrevious: false, hasNext: false });
    const statusOf = async (q: string) =>
      (await send("QUERY", `${path}/search`, headers, { q })).status;

    expect(await statusOf("𠮷".repeat(100))).toBe(200);
    expect(await statusOf("𠮷".repeat(101))).toBe(422);
  });
});

describe("連携を使う操作に共通の拒否", () => {
  const operations = [
    ["DELETE", "", undefined],
    ["QUERY", "/balances", {}],
    ["QUERY", "/search", {}],
  ] as const;

  it.each(operations)("%s %sは、未ログインなら401を返す", async (method, suffix, body) => {
    const { path } = await createLinkedUser();
    expect((await send(method, `${path}${suffix}`, undefined, body)).status).toBe(401);
  });

  it.each(operations)(
    "%s %sは、ほかの人の連携・Accounts連携・存在しない連携に404を返す",
    async (method, suffix, body) => {
      const { userId, headers } = await createSignedInUser();
      const other = await createLinkedUser();
      const accounts = await createConnection(userId, { providerId: "accounts" });

      for (const id of [other.connection.id, accounts.id, "unknown"]) {
        const response = await send(method, `${CONNECTIONS_PATH}/${id}${suffix}`, headers, body);
        expect(response.status).toBe(404);
        expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
      }
      expect(await isLinked(other.connection.id)).toEqual({
        accessToken: true,
        refreshToken: true,
      });
    },
  );

  it.each(["/balances", "/search"])("%sは、解除済みの連携に403を返す", async (suffix) => {
    const { headers, path } = await createLinkedUser();
    await send("DELETE", path, headers);

    const response = await send("QUERY", `${path}${suffix}`, headers, {});

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "POINTS_LINK_REQUIRED" });
  });
});
