import BigNumber from "bignumber.js";
import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { http, HttpResponse } from "msw";
import { nanoid } from "nanoid";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { createUser } from "../../test/support/auth.ts";
import { useMockNetwork } from "../../test/support/login-providers.ts";
import {
  createPointsServer,
  type FakePointsServer,
  problem,
} from "../../test/support/oauth-server.ts";
import { linkToPoints } from "../../test/support/points-connections.ts";
import type { DebitRequest, PreparedDebit } from "../../usecases/ports/settlement-gateway.ts";
import { createAuth } from "../auth/auth.ts";
import { readPointsClients } from "../auth/oauth-client-config.ts";
import { createTokenCipher } from "../auth/token-cipher.ts";
import { account } from "../db/schema/auth.ts";
import { notification } from "../db/schema/notification.ts";
import { PointsSettlements } from "./points-settlements.ts";
import { PointsTokens } from "./points-tokens.ts";

/**
 * 一括精算の準備・送信と、応答の区別を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#一括精算
 */

const db = drizzle(env.DB);
const cipher = createTokenCipher(createAuth(env));
const network = useMockNetwork();
const settlements = new PointsSettlements(new PointsTokens(db, readPointsClients(env), cipher));

afterEach(() => {
  vi.useRealTimers();
});

function setUp() {
  const points = createPointsServer();
  network.use(...points.handlers);
  return points;
}

type Connection = Awaited<ReturnType<typeof linkToPoints>>;

/** 落札者の連携を、人数分だけ作る。 */
async function createConnections(
  points: FakePointsServer,
  count: number,
  options: { isExpired?: boolean; updatedAt?: Date } = {},
): Promise<Connection[]> {
  const { id: userId } = await createUser();
  return Promise.all(
    Array.from({ length: count }, () => linkToPoints(points, { userId, ...options })),
  );
}

/** 位置ごとに必要額の違う要求を作る。 */
function createRequest(connections: readonly Connection[]): DebitRequest {
  return {
    idempotencyKey: nanoid(),
    winners: connections.map(({ id }, index) => ({
      pointsConnectionId: id,
      components: [
        { evaluationCriterionId: "criterion-1", requiredAmount: new BigNumber(index).plus("0.5") },
        { evaluationCriterionId: "criterion-2", requiredAmount: new BigNumber("1e25") },
      ],
    })),
  };
}

/** 送れる状態になることを確かめ、送る準備のできた要求を返す。 */
async function prepareReady(request: DebitRequest): Promise<PreparedDebit> {
  const preparation = await settlements.prepare(request);
  if (preparation.outcome !== "READY") throw new Error(preparation.outcome);
  return preparation.debit;
}

async function findConnection({ id }: Connection) {
  return (await db.select().from(account).where(eq(account.id, id)).get())!;
}

async function listNotificationTypes({ userId }: Connection) {
  const rows = await db.select().from(notification).where(eq(notification.recipientUserId, userId));
  return rows.map(({ notificationType }) => notificationType);
}

const invalidGrant = () => HttpResponse.json({ error: "invalid_grant" }, { status: 400 });

describe("送る準備", () => {
  it("全員のAccess Tokenが有効なら、更新せずに、渡した順の1つの要求で引き落とす", async () => {
    const points = setUp();
    const connections = await createConnections(points, 2);
    const request = createRequest(connections);

    const debit = await prepareReady(request);
    expect(points.debits).toEqual([]);
    const result = await debit.send();

    expect(points.tokenRequests).toEqual([]);
    expect(points.debits).toEqual([
      {
        idempotencyKey: request.idempotencyKey,
        debitedAt: expect.any(String),
        winners: [
          {
            sub: connections[0]!.accountId,
            components: [
              { evaluationCriterionId: "criterion-1", requiredAmount: "0.5" },
              {
                evaluationCriterionId: "criterion-2",
                requiredAmount: "10000000000000000000000000",
              },
            ],
          },
          {
            sub: connections[1]!.accountId,
            components: [
              { evaluationCriterionId: "criterion-1", requiredAmount: "1.5" },
              {
                evaluationCriterionId: "criterion-2",
                requiredAmount: "10000000000000000000000000",
              },
            ],
          },
        ],
      },
    ]);
    expect(result).toEqual({
      outcome: "DEBITED",
      debitedAt: new Date(points.debits[0]!.debitedAt),
    });
  });

  it("期限が切れた人だけを更新し、新しいAccess Tokenで送る", async () => {
    const points = setUp();
    const [expired] = await createConnections(points, 1, { isExpired: true });
    const [valid] = await createConnections(points, 1);
    points.rejectedAccessTokens.add(points.issued[0]!.accessToken);

    const debit = await prepareReady(createRequest([expired!, valid!]));

    expect(points.tokenRequests).toHaveLength(1);
    expect(await debit.send()).toMatchObject({ outcome: "DEBITED" });
  });

  // 外部への要求は、1回の実行につき50回までしか送れない。
  it("1回に更新する人数を抑え、残りは次の呼び出しで続ける", async () => {
    const points = setUp();
    let requestCount = 0;
    network.events.on("request:start", () => {
      requestCount += 1;
    });
    const connections = await createConnections(points, 20, { isExpired: true });
    const request = createRequest(connections);
    // 更新の要求は、応答を受け取れなければ3回まで送る。
    points.interceptTokenRequest = (parameters) => {
      const token = parameters.get("refresh_token");
      const attempts = points.tokenRequests.filter((sent) => sent.get("refresh_token") === token);
      return attempts.length < 3 ? HttpResponse.error() : undefined;
    };

    expect(await settlements.prepare(request)).toEqual({ outcome: "TOKENS_REMAINING" });
    expect(requestCount).toBeLessThan(50);
    expect(points.tokenRequests.length).toBeGreaterThan(0);

    requestCount = 0;
    const debit = await prepareReady(request);
    expect(await debit.send()).toMatchObject({ outcome: "DEBITED" });
    expect(requestCount).toBeLessThanOrEqual(50);
    network.events.removeAllListeners();
  });

  it("解除済みか確定失効の連携があれば、ほかの人を更新せずに、その連携を返す", async () => {
    const points = setUp();
    const connections = await createConnections(points, 3, { isExpired: true });
    await db
      .update(account)
      .set({ accessToken: null, refreshToken: null })
      .where(eq(account.id, connections[1]!.id));

    expect(await settlements.prepare(createRequest(connections))).toEqual({
      outcome: "UNAUTHORIZED",
      pointsConnectionIds: [connections[1]!.id],
    });
    expect(points.tokenRequests).toEqual([]);
  });

  it("更新がinvalid_grantになった連携を確定失効にして返し、ほかの人の更新は保つ", async () => {
    const points = setUp();
    const [rejected, other] = await createConnections(points, 2, { isExpired: true });
    const [{ refreshToken }] = points.issued as [(typeof points.issued)[number]];
    points.interceptTokenRequest = (parameters) =>
      parameters.get("refresh_token") === refreshToken ? invalidGrant() : undefined;

    expect(await settlements.prepare(createRequest([rejected!, other!]))).toEqual({
      outcome: "UNAUTHORIZED",
      pointsConnectionIds: [rejected!.id],
    });

    expect(await findConnection(rejected!)).toMatchObject({ refreshToken: null });
    expect(await listNotificationTypes(rejected!)).toEqual(["POINTS_REAUTH_REQUIRED"]);
    // 除いた後は、更新済みのトークンで送れる。
    const debit = await prepareReady(createRequest([other!]));
    expect(await debit.send()).toMatchObject({ outcome: "DEBITED" });
  });

  it("90日間更新していない連携を、更新せずに確定失効にして返す", async () => {
    const points = setUp();
    const [connection] = await createConnections(points, 1, {
      isExpired: true,
      updatedAt: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000),
    });

    expect(await settlements.prepare(createRequest([connection!]))).toEqual({
      outcome: "UNAUTHORIZED",
      pointsConnectionIds: [connection!.id],
    });
    expect(points.tokenRequests).toEqual([]);
  });

  it("更新が429なら、残りの人の更新をやめ、待つ時刻を返す", async () => {
    const points = setUp();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T00:00:00Z") });
    const connections = await createConnections(points, 12, { isExpired: true });
    points.interceptTokenRequest = () =>
      HttpResponse.json({}, { status: 429, headers: { "X-Retry-After": "60" } });

    expect(await settlements.prepare(createRequest(connections))).toEqual({
      outcome: "UNAVAILABLE",
      retryAt: new Date("2026-12-24T00:01:00Z"),
      cause: expect.objectContaining({ status: 429 }),
    });
    expect(points.tokenRequests.length).toBeLessThan(12);
    expect(await listNotificationTypes(connections[0]!)).toEqual([]);
  });

  it("確定失効と429が重なったら、確定失効の連携と、待つ時刻を合わせて返す", async () => {
    const points = setUp();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T00:00:00Z") });
    const [rejected, limited] = await createConnections(points, 2, { isExpired: true });
    const [{ refreshToken }] = points.issued as [(typeof points.issued)[number]];
    points.interceptTokenRequest = (parameters) =>
      parameters.get("refresh_token") === refreshToken
        ? invalidGrant()
        : HttpResponse.json({}, { status: 429, headers: { "Retry-After": "60" } });

    expect(await settlements.prepare(createRequest([rejected!, limited!]))).toEqual({
      outcome: "UNAUTHORIZED",
      pointsConnectionIds: [rejected!.id],
      retryAt: new Date("2026-12-24T00:01:00Z"),
    });
  });

  it.each([
    [
      "トークンの更新",
      (points: FakePointsServer) => {
        points.interceptTokenRequest = () => new HttpResponse(null, { status: 503 });
      },
    ],
    [
      "discovery",
      (points: FakePointsServer) => {
        network.use(
          http.get(`${points.origin}/.well-known/openid-configuration`, () => HttpResponse.error()),
        );
      },
    ],
  ])("%sの一時的な障害では、連携を保つ", async (_, breakDown) => {
    const points = setUp();
    const [connection] = await createConnections(points, 1, { isExpired: true });
    breakDown(points);

    expect(await settlements.prepare(createRequest([connection!]))).toMatchObject({
      outcome: "UNAVAILABLE",
      cause: expect.any(Error),
    });
    expect(await findConnection(connection!)).toMatchObject({
      refreshToken: connection!.refreshToken,
    });
  });
});

describe("送信の結果", () => {
  it("引き落としの後に応答が失われたら結果不明とし、更新したトークンの同じキーの再送で初回の結果を受け取る", async () => {
    const points = setUp();
    const connections = await createConnections(points, 2);
    const request = createRequest(connections);
    points.interceptDebit = async (process) => {
      await process();
      return HttpResponse.error();
    };
    const debit = await prepareReady(request);
    expect(await debit.send()).toEqual({ outcome: "UNKNOWN", cause: expect.any(Error) });

    points.interceptDebit = (process) => process();
    await db
      .update(account)
      .set({ accessTokenExpiresAt: new Date(0) })
      .where(eq(account.userId, connections[0]!.userId));
    const resent = await prepareReady(request);

    expect(await resent.send()).toEqual({
      outcome: "DEBITED",
      debitedAt: new Date(points.debits[0]!.debitedAt),
    });
    expect(points.debits).toHaveLength(1);
  });

  it("人ごとの拒否を、渡した並びの位置と理由で返す", async () => {
    const points = setUp();
    const connections = await createConnections(points, 3);
    points.rejectedSubjects
      .set(connections[0]!.accountId, "INSUFFICIENT_BALANCE")
      .set(connections[2]!.accountId, "AUTHORIZATION_UNAVAILABLE");

    const debit = await prepareReady(createRequest(connections));

    expect(await debit.send()).toEqual({
      outcome: "REJECTED",
      rejectedWinners: [
        { index: 0, reason: "INSUFFICIENT_BALANCE" },
        { index: 2, reason: "AUTHORIZATION_UNAVAILABLE" },
      ],
    });
  });

  it("429は、待つ時刻とともに、引き落としの処理の前の拒否として返す", async () => {
    const points = setUp();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T00:00:00Z") });
    const debit = await prepareReady(createRequest(await createConnections(points, 1)));
    points.interceptDebit = () => problem(429, "RATE_LIMITED", { "Retry-After": "60" });

    expect(await debit.send()).toEqual({
      outcome: "RATE_LIMITED",
      retryAt: new Date("2026-12-24T00:01:00Z"),
      cause: expect.any(Error),
    });
  });

  const reason = "INSUFFICIENT_BALANCE";
  it.each([
    ["評価軸の不存在", problem(404, "RESOURCE_NOT_FOUND"), "CRITERION_UNAVAILABLE"],
    ["評価軸の停止", problem(409, "EVALUATION_CRITERION_INACTIVE"), "CRITERION_UNAVAILABLE"],
    ["キーの欠落", problem(400, "IDEMPOTENCY_KEY_REQUIRED"), "PROCEDURE_FAILED"],
    ["クライアントの混在", problem(403, "ACCESS_TOKEN_CLIENT_MISMATCH"), "PROCEDURE_FAILED"],
    ["同じキーで違う内容", problem(409, "IDEMPOTENCY_KEY_REUSED"), "PROCEDURE_FAILED"],
    ["本文の上限の超過", problem(413, "REQUEST_BODY_TOO_LARGE"), "PROCEDURE_FAILED"],
    ["入力の誤り", problem(422, "VALIDATION_FAILED"), "PROCEDURE_FAILED"],
    ["拒否された人のない拒否", problem(409, reason), "PROCEDURE_FAILED"],
    [
      "拒否された人が空の拒否",
      problem(409, reason, {}, { rejectedWinners: [] }),
      "PROCEDURE_FAILED",
    ],
    [
      "位置が範囲外の拒否",
      problem(409, reason, {}, { rejectedWinners: [{ index: 1, reason }] }),
      "PROCEDURE_FAILED",
    ],
    ["500", problem(500, "INTERNAL_ERROR"), "UNKNOWN"],
    ["503", problem(503, "DEPENDENCY_UNAVAILABLE"), "UNKNOWN"],
    ["契約と違う成功", Response.json({ data: { status: "DEBITED" } }), "UNKNOWN"],
    ["JSONでない成功", new Response("<html>"), "UNKNOWN"],
    ["Pointsの形式でない失敗", new Response("<html>", { status: 403 }), "UNKNOWN"],
    ["転送", new Response(null, { status: 302, headers: { Location: "/" } }), "UNKNOWN"],
  ])("%sを区別する", async (_, response, outcome) => {
    const points = setUp();
    const debit = await prepareReady(createRequest(await createConnections(points, 1)));
    points.interceptDebit = () => response;

    expect(await debit.send()).toMatchObject({ outcome });
  });

  it("503が待つ時刻を示したら、結果不明とともに返す", async () => {
    const points = setUp();
    const debit = await prepareReady(createRequest(await createConnections(points, 1)));
    points.interceptDebit = () =>
      problem(503, "DEPENDENCY_UNAVAILABLE", { "Retry-After": "Fri, 25 Dec 2026 00:00:00 GMT" });

    expect(await debit.send()).toMatchObject({
      outcome: "UNKNOWN",
      retryAt: new Date("2026-12-25T00:00:00Z"),
    });
  });
});

describe("認可の拒否を受けたトークン", () => {
  const HOUR_MS = 60 * 60 * 1000;

  /** 1人目のトークンだけが拒否された状態にする。 */
  async function rejectFirst({
    updatedAt,
    settlementCreatedAt,
  }: {
    updatedAt: Date;
    settlementCreatedAt: Date;
  }) {
    const points = setUp();
    const connections = await createConnections(points, 2, { updatedAt });
    const request = createRequest(connections);
    points.rejectedAccessTokens.add(points.issued[0]!.accessToken);
    const debit = await prepareReady(request);
    expect(await debit.send()).toEqual({
      outcome: "REJECTED",
      rejectedWinners: [{ index: 0, reason: "AUTHORIZATION_UNAVAILABLE" }],
    });
    return {
      points,
      connections,
      request,
      rejectTokens: () => debit.rejectTokens({ winnerIndexes: [0], settlementCreatedAt }),
    };
  }

  it("精算を作る前のトークンなら、次の準備で更新し、同じキーで引き落とせる", async () => {
    const { points, connections, request, rejectTokens } = await rejectFirst({
      updatedAt: new Date(Date.now() - HOUR_MS),
      settlementCreatedAt: new Date(),
    });

    await rejectTokens();
    const debit = await prepareReady(request);

    expect(points.tokenRequests).toHaveLength(1);
    expect(await debit.send()).toMatchObject({ outcome: "DEBITED" });
    expect(await listNotificationTypes(connections[0]!)).toEqual([]);
  });

  it("更新したトークンも拒否されたら確定失効とし、次の準備で認可の無効として返す", async () => {
    const { points, connections, request, rejectTokens } = await rejectFirst({
      updatedAt: new Date(Date.now() - HOUR_MS),
      settlementCreatedAt: new Date(Date.now() - 1_000),
    });
    await rejectTokens();
    points.rejectedSubjects.set(connections[0]!.accountId, "AUTHORIZATION_UNAVAILABLE");

    const debit = await prepareReady(request);
    expect(await debit.send()).toMatchObject({ outcome: "REJECTED" });
    await debit.rejectTokens({
      winnerIndexes: [0],
      settlementCreatedAt: new Date(Date.now() - 1_000),
    });

    expect(await settlements.prepare(request)).toEqual({
      outcome: "UNAUTHORIZED",
      pointsConnectionIds: [connections[0]!.id],
    });
    expect(points.tokenRequests).toHaveLength(1);
    expect(await listNotificationTypes(connections[0]!)).toEqual(["POINTS_REAUTH_REQUIRED"]);
  });

  it.each([
    ["作る前", HOUR_MS],
    ["作った後", -HOUR_MS],
  ])(
    "精算を%sのトークンでも、本人が先に再認可していれば、新しいトークンをそのまま使う",
    async (_, age) => {
      const { points, connections, request, rejectTokens } = await rejectFirst({
        updatedAt: new Date(Date.now() - age),
        settlementCreatedAt: new Date(),
      });
      const renewed = points.issueTokens(connections[0]!.accountId);
      await db
        .update(account)
        .set({
          accessToken: await cipher.encrypt(renewed.accessToken),
          refreshToken: await cipher.encrypt(renewed.refreshToken),
        })
        .where(eq(account.id, connections[0]!.id));

      await rejectTokens();
      const debit = await prepareReady(request);

      expect(points.tokenRequests).toEqual([]);
      expect(await debit.send()).toMatchObject({ outcome: "DEBITED" });
      expect(await listNotificationTypes(connections[0]!)).toEqual([]);
    },
  );
});
