import {
  createExecutionContext,
  runInDurableObject,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env, exports, waitUntil } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { delay, HttpResponse } from "msw";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import type { AuctionVersion } from "../../../shared/contracts/auction-inputs.ts";
import type { ProblemDetails } from "../../../shared/contracts/problem-details.ts";
import { APP_ADMIN_ROLE } from "../../../shared/contracts/auth.ts";
import { createApp, createDependencies } from "../../app.ts";
import { createAuth } from "../../infrastructure/auth/auth.ts";
import { createTokenCipher } from "../../infrastructure/auth/token-cipher.ts";
import { D1AuctionRepository } from "../../infrastructure/db/repositories/auction-repository.ts";
import { auction } from "../../infrastructure/db/schema/auction.ts";
import { notification } from "../../infrastructure/db/schema/notification.ts";
import worker from "../../server.ts";
import { createSignedInUser } from "../../test/support/auth.ts";
import { auctionRooms } from "../../test/support/bidding.ts";
import { auctionFactory, pointsConnectionFactory } from "../../test/support/factories.ts";
import { useMockNetwork } from "../../test/support/login-providers.ts";
import { createPointsServer, problem } from "../../test/support/oauth-server.ts";
import { cancelAuction } from "../../usecases/cancel-auction.ts";

/**
 * 出品の作成・編集・取消のAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#出品api
 */

const db = drizzle(env.DB);
const cipher = createTokenCipher(createAuth(env));
const network = useMockNetwork();
const HOUR_MS = 60 * 60 * 1000;
const POINTS_PATHS = {
  POINT_PACKAGE: "/api/v1/point-packages",
  EVALUATION_CRITERION: "/api/v1/evaluation-criteria",
};

type Json = Record<string, unknown>;
type AuctionRow = typeof auction.$inferSelect;

function request(
  method: string,
  path: string,
  headers: Headers | undefined,
  body: Json,
  idempotencyKey?: string,
) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Origin", env.APP_ORIGIN);
  requestHeaders.set("Content-Type", "application/json");
  if (idempotencyKey) requestHeaders.set("Idempotency-Key", idempotencyKey);
  return new Request(`${env.APP_ORIGIN}/api/v1/auctions${path}`, {
    method,
    headers: requestHeaders,
    body: JSON.stringify(body),
  });
}

/** 出品者と有効なPoints連携を作り、出品のAPIを呼ぶ関数を返す。 */
async function createSeller(overrides: { role?: string } = {}) {
  const { userId, headers } = await createSignedInUser(overrides);
  const connection = await createConnection(userId);
  return {
    userId,
    headers,
    connection,
    create: (auctions: Json[], idempotencyKey: string = nanoid()) =>
      exports.default.fetch(request("POST", "", headers, { auctions }, idempotencyKey)),
    update: (auctionId: string, body: Json) =>
      exports.default.fetch(request("PATCH", `/${auctionId}`, headers, body)),
    cancel: (auctionId: string) =>
      exports.default.fetch(request("POST", `/${auctionId}/cancellations`, headers, {})),
  };
}

async function createConnection(
  userId: string,
  overrides: Partial<Parameters<typeof pointsConnectionFactory.create>[0]> = {},
) {
  return pointsConnectionFactory.create({
    userId,
    accessTokenExpiresAt: new Date(Date.now() + HOUR_MS),
    ...overrides,
  });
}

/** Pointsが返す、評価軸1件分の計算情報を作る。 */
function criterion(evaluationCriterionId: string, overrides: Json = {}) {
  return {
    evaluationCriterionId,
    weight: 1,
    minimumUnit: "1",
    status: "ACTIVE",
    buyNowEnabled: true,
    isPublic: true,
    anonymized: false,
    name: `軸${evaluationCriterionId}`,
    ...overrides,
  };
}

/** Pointsが返す、パッケージか評価軸の詳細を作る。 */
function item(id: string, calculation: Json[], overrides: Json = {}) {
  return { id, name: `品目${id}`, isPublic: true, status: "ACTIVE", calculation, ...overrides };
}

type ItemResponse = ReturnType<typeof item> | (() => Response);

/**
 * Pointsにあるパッケージと評価軸を用意する。
 * 用意していない項目には404を返し、受け取った要求の経路を`requested`に記録する。
 */
function servePoints({
  packages = {},
  criteria = {},
}: { packages?: Record<string, ItemResponse>; criteria?: Record<string, ItemResponse> } = {}) {
  const points = createPointsServer();
  const requested: string[] = [];
  const serve = (type: keyof typeof POINTS_PATHS, items: Record<string, ItemResponse>) =>
    ["x", "y", "z", "p", "q", "missing", ...Object.keys(items)].map((id) =>
      points.resource("QUERY", `${POINTS_PATHS[type]}/${id}`, () => {
        requested.push(`${POINTS_PATHS[type]}/${id}`);
        const found = items[id];
        if (typeof found === "function") return found();
        return found
          ? HttpResponse.json({ data: found, meta: {} })
          : problem(404, "RESOURCE_NOT_FOUND");
      }),
    );
  network.use(
    ...points.handlers,
    ...serve("POINT_PACKAGE", packages),
    ...serve("EVALUATION_CRITERION", {
      x: item("x", [criterion("x")]),
      y: item("y", [criterion("y")]),
      ...criteria,
    }),
  );
  return { points, requested };
}

/** 評価軸`x`だけで入札する、必須の項目だけの出品の入力。 */
function input(pointsConnectionId: string, overrides: Json = {}): Json {
  return {
    title: "商品",
    pointsConnectionId,
    evaluationCriteria: [{ evaluationCriterionId: "x", weight: 1 }],
    quantity: 1,
    startsAt: new Date(Date.now() + HOUR_MS).toISOString(),
    endsAt: new Date(Date.now() + 2 * HOUR_MS).toISOString(),
    ...overrides,
  };
}

/** 開始前のオークションを作る。 */
function createScheduled(sellerUserId: string, overrides: Partial<AuctionRow> = {}) {
  return auctionFactory.create({
    sellerUserId,
    status: "SCHEDULED",
    startsAt: new Date(Date.now() + HOUR_MS),
    endsAt: new Date(Date.now() + 2 * HOUR_MS),
    ...overrides,
  });
}

async function readAuction(auctionId: string) {
  return (await db.select().from(auction).where(eq(auction.id, auctionId)).get())!;
}

/** AuctionRoomが次に起きる時刻。 */
function readAlarm(auctionId: string) {
  return runInDurableObject(env.AUCTION_ROOMS.getByName(auctionId), (_, { storage }) =>
    storage.getAlarm(),
  );
}

function listAuctionsOf(sellerUserId: string) {
  return db.select().from(auction).where(eq(auction.sellerUserId, sellerUserId));
}

function listNotifications(recipientUserId: string) {
  return db.select().from(notification).where(eq(notification.recipientUserId, recipientUserId));
}

async function readData<Data>(response: Response, status: number) {
  expect(response.status).toBe(status);
  return (await response.json<{ data: Data }>()).data;
}

/** 失敗の応答の、コードと、項目ごとの誤り。 */
async function readProblem(response: Response) {
  const { status, code, errors } = await response.json<ProblemDetails>();
  expect(response.status).toBe(status);
  return { status, code, errors: errors?.map(({ message: _message, ...error }) => error) };
}

/** 入力の誤りの応答であることを確かめ、項目ごとの誤りを返す。 */
async function readInputErrors(response: Response) {
  const { code, errors } = await readProblem(response);
  expect(code).toBe("VALIDATION_FAILED");
  return errors;
}

// --------------------------------------------------

describe("createAuctions", () => {
  it("パッケージと評価軸を展開した計算条件を、送った順に保存する", async () => {
    const seller = await createSeller();
    servePoints({
      packages: {
        p: item("p", [
          criterion("x", { weight: 3, minimumUnit: "0.1" }),
          criterion("y", {
            weight: 2,
            minimumUnit: "0.05",
            isPublic: false,
            anonymized: true,
            name: "匿名Aの評価軸",
          }),
        ]),
        q: item("q", [criterion("x")], { isPublic: false }),
      },
      criteria: { z: item("z", [criterion("z", { minimumUnit: "0.1" })]) },
    });
    const startsAt = new Date(Date.now() + HOUR_MS);
    const endsAt = new Date(Date.now() + 2 * HOUR_MS);

    const data = await readData<AuctionVersion[]>(
      await seller.create([
        input(seller.connection.id, {
          title: " 商品1 ",
          description: "1行目\r\n2行目",
          externalUrls: ["https://EXAMPLE.com/a/../b"],
          pointPackages: [{ pointPackageId: "p", weight: 1 }],
          evaluationCriteria: [{ evaluationCriterionId: "z", weight: 1 }],
          quantity: 3,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          buyNowPrice: "10.0",
          extensionThresholdSeconds: 60,
          extensionDurationSeconds: 120,
          maxExtensions: 5,
        }),
        input(seller.connection.id, {
          title: "商品2",
          pointPackages: [{ pointPackageId: "q", weight: 7 }],
          evaluationCriteria: [],
        }),
      ]),
      201,
    );

    expect(data).toEqual([
      { auctionId: expect.any(String), version: 1 },
      { auctionId: expect.any(String), version: 1 },
    ]);
    const [first, second] = await Promise.all(data.map(({ auctionId }) => readAuction(auctionId)));
    // Xの0.1とYの0.05、Zの0.1を、3対2対5で同時に満たす最小の刻みは1になる。
    expect(first).toEqual({
      id: data[0]!.auctionId,
      sellerUserId: seller.userId,
      providerId: "points-local",
      packageNames: ["品目p"],
      pointPackageComponents: [
        {
          evaluationCriterionId: "x",
          weight: 3,
          minimumUnit: "0.1",
          buyNowEnabled: true,
          publicName: "軸x",
        },
        {
          evaluationCriterionId: "y",
          weight: 2,
          minimumUnit: "0.05",
          buyNowEnabled: true,
          publicName: null,
        },
        {
          evaluationCriterionId: "z",
          weight: 5,
          minimumUnit: "0.1",
          buyNowEnabled: true,
          publicName: "軸z",
        },
      ],
      title: "商品1",
      description: "1行目\n2行目",
      externalUrls: ["https://example.com/b"],
      quantity: 3,
      startsAt,
      endsAt,
      buyNowPriceTickCount: expect.objectContaining({}),
      currentPrice: expect.objectContaining({}),
      extensionThresholdSeconds: 60,
      extensionDurationSeconds: 120,
      maxExtensions: 5,
      extensionCount: 0,
      status: "SCHEDULED",
      version: 1,
      createdAt: expect.any(Date),
      updatedAt: first!.createdAt,
    });
    expect(first!.buyNowPriceTickCount!.toFixed()).toBe("10");
    expect(first!.currentPrice.toFixed()).toBe("0");
    expect(second).toMatchObject({
      title: "商品2",
      description: null,
      externalUrls: [],
      packageNames: [],
      pointPackageComponents: [{ evaluationCriterionId: "x", weight: 1 }],
      buyNowPriceTickCount: null,
      extensionThresholdSeconds: null,
      extensionDurationSeconds: null,
      maxExtensions: null,
    });
  });

  it("同じ名義の同じ項目は1回だけ取得し、期限切れのトークンも1回だけ更新する", async () => {
    const seller = await createSeller();
    const expired = await createConnection(seller.userId, {
      accessToken: await cipher.encrypt("expired"),
      refreshToken: await cipher.encrypt("refresh"),
      accessTokenExpiresAt: new Date(0),
    });
    const { points, requested } = servePoints();
    const both = ["x", "y"].map((evaluationCriterionId) => ({ evaluationCriterionId, weight: 1 }));

    const response = await seller.create([
      input(expired.id, { evaluationCriteria: both }),
      input(expired.id, { evaluationCriteria: both.toReversed() }),
      input(expired.id),
    ]);

    expect(response.status).toBe(201);
    expect(requested.sort()).toEqual([
      `${POINTS_PATHS.EVALUATION_CRITERION}/x`,
      `${POINTS_PATHS.EVALUATION_CRITERION}/y`,
    ]);
    expect(points.tokenRequests).toHaveLength(1);
  });

  it("同じキーの再送には初回の結果を返し、内容が違えば拒否する", async () => {
    const seller = await createSeller();
    const { requested } = servePoints();
    const auctions = [input(seller.connection.id)];
    const first = await readData(await seller.create(auctions, "key"), 201);

    expect(await readData(await seller.create(auctions, "key"), 201)).toEqual(first);
    expect(requested).toHaveLength(1);
    expect(
      await readProblem(await seller.create([{ ...auctions[0], title: "別" }], "key")),
    ).toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });
    expect(await listAuctionsOf(seller.userId)).toHaveLength(1);
  });

  it("同じキーの要求が重なっても、1回だけ作成して同じ結果を返す", async () => {
    const seller = await createSeller();
    servePoints();
    const auctions = [input(seller.connection.id)];

    const responses = await Promise.all(
      Array.from({ length: 3 }, async () => seller.create(auctions, "key")),
    );

    const [first, ...others] = await Promise.all(
      responses.map((response) => readData(response, 201)),
    );
    expect(others).toEqual([first, first]);
    expect(await listAuctionsOf(seller.userId)).toHaveLength(1);
  });

  it("書式の誤りは、全件・全項目をまとめて返す", async () => {
    const seller = await createSeller();
    const response = await seller.create([
      input(seller.connection.id, { title: undefined, buyNowPrice: 1 }),
      input(seller.connection.id, {
        evaluationCriteria: [{ evaluationCriterionId: "x", weight: 0 }],
        endsAt: new Date(0).toISOString(),
        maxExtensions: 1,
      }),
    ]);

    expect(await readInputErrors(response)).toEqual([
      { field: "auctions.0.title", code: "REQUIRED" },
      { field: "auctions.0.buyNowPrice", code: "INVALID_TYPE" },
      { field: "auctions.1.evaluationCriteria.0.weight", code: "OUT_OF_RANGE" },
      { field: "auctions.1.startsAt", code: "INVALID_PERIOD" },
      { field: "auctions.1.extensionThresholdSeconds", code: "REQUIRED" },
      { field: "auctions.1.extensionDurationSeconds", code: "REQUIRED" },
    ]);
    expect(await readInputErrors(await seller.create([]))).toEqual([
      { field: "auctions", code: "INVALID_LENGTH" },
    ]);
  });

  it("Pointsの情報と照らした誤りを全件・全項目返し、正しい出品も作らない", async () => {
    const seller = await createSeller();
    servePoints({
      packages: {
        p: () => problem(409, "POINT_PACKAGE_LIMIT_EXCEEDED"),
        q: item("q", [criterion("x"), criterion("y", { status: "INACTIVE" })]),
      },
      criteria: {
        y: item("y", [criterion("y", { status: "INACTIVE" })], { status: "INACTIVE" }),
        z: item("z", [criterion("z", { minimumUnit: "0.5", buyNowEnabled: false })]),
      },
    });
    const past = { startsAt: new Date(0).toISOString(), endsAt: new Date(1).toISOString() };

    const response = await seller.create([
      input(seller.connection.id),
      input(seller.connection.id, {
        ...past,
        pointPackages: [
          { pointPackageId: "p", weight: 1 },
          { pointPackageId: "q", weight: 1 },
        ],
        evaluationCriteria: [
          { evaluationCriterionId: "missing", weight: 1 },
          { evaluationCriterionId: "y", weight: 1 },
        ],
      }),
      input(seller.connection.id, {
        evaluationCriteria: [{ evaluationCriterionId: "z", weight: 1 }],
        buyNowPrice: "0.7",
      }),
    ]);

    expect(await readInputErrors(response)).toEqual([
      { field: "auctions.1.pointPackages.0.pointPackageId", code: "OUT_OF_RANGE" },
      { field: "auctions.1.pointPackages.1.pointPackageId", code: "POINTS_ITEM_INACTIVE" },
      {
        field: "auctions.1.evaluationCriteria.0.evaluationCriterionId",
        code: "POINTS_ITEM_NOT_FOUND",
      },
      {
        field: "auctions.1.evaluationCriteria.1.evaluationCriterionId",
        code: "POINTS_ITEM_INACTIVE",
      },
      { field: "auctions.1.endsAt", code: "OUT_OF_RANGE" },
      { field: "auctions.2.buyNowPrice", code: "BUY_NOW_NOT_ALLOWED" },
      {
        field: "auctions.2.buyNowPrice",
        code: "PRICE_NOT_MULTIPLE_OF_TICK",
        packageTick: "0.5",
      },
    ]);
    expect(await listAuctionsOf(seller.userId)).toEqual([]);
  });

  it("停止中のパッケージは、構成する評価軸が有効でも拒否する", async () => {
    const seller = await createSeller();
    servePoints({ packages: { p: item("p", [criterion("x")], { status: "INACTIVE" }) } });

    const response = await seller.create([
      input(seller.connection.id, {
        pointPackages: [{ pointPackageId: "p", weight: 1 }],
        evaluationCriteria: [],
      }),
    ]);

    expect(await readInputErrors(response)).toEqual([
      { field: "auctions.0.pointPackages.0.pointPackageId", code: "POINTS_ITEM_INACTIVE" },
    ]);
  });

  it("展開後の重みが上限を超えたら、重みの項目を範囲外とする", async () => {
    const seller = await createSeller();
    servePoints();
    const response = await seller.create([
      input(seller.connection.id, {
        evaluationCriteria: [
          { evaluationCriterionId: "x", weight: Number.MAX_SAFE_INTEGER },
          { evaluationCriterionId: "y", weight: 1 },
        ],
      }),
    ]);

    expect(await readInputErrors(response)).toEqual([
      { field: "auctions.0.evaluationCriteria.0.weight", code: "OUT_OF_RANGE" },
      { field: "auctions.0.evaluationCriteria.1.weight", code: "OUT_OF_RANGE" },
    ]);
  });

  it("名義とパッケージ・評価軸の組が20を超えたら、Pointsから取得せずに拒否する", async () => {
    const seller = await createSeller();
    const ids = Array.from({ length: 21 }, (_, index) => `c${index}`);
    const { requested } = servePoints({
      criteria: Object.fromEntries(ids.map((id) => [id, item(id, [criterion(id)])])),
    });
    const listings = ids.map((evaluationCriterionId) =>
      input(seller.connection.id, { evaluationCriteria: [{ evaluationCriterionId, weight: 1 }] }),
    );

    expect(await readInputErrors(await seller.create(listings))).toEqual([
      { field: "auctions", code: "TOO_MANY_POINTS_ITEMS" },
    ]);
    expect(requested).toEqual([]);
    expect((await seller.create(listings.slice(1))).status).toBe(201);
  });

  it("本人の有効な連携でない名義を、1件でも含めば、ほかの誤りより先に拒否する", async () => {
    const seller = await createSeller();
    const other = await createSeller();
    const unlinked = await createConnection(seller.userId, {
      accessToken: null,
      refreshToken: null,
    });
    servePoints();
    const invalid = input(seller.connection.id, {
      evaluationCriteria: [{ evaluationCriterionId: "missing", weight: 1 }],
    });

    for (const id of [other.connection.id, unlinked.id, "unknown"]) {
      expect(await readProblem(await seller.create([invalid, input(id)]))).toMatchObject({
        status: 403,
        code: "POINTS_LINK_REQUIRED",
      });
    }
    expect(await listAuctionsOf(seller.userId)).toEqual([]);
  });

  it("取得の途中で認可の確定失効が分かれば403、Pointsから取得できなければ503を返す", async () => {
    const seller = await createSeller();
    servePoints({ criteria: { x: () => problem(429, "RATE_LIMITED", { "Retry-After": "7" }) } });
    const unavailable = await seller.create([input(seller.connection.id)]);
    expect(unavailable.headers.get("Retry-After")).toBe("7");
    expect(await readProblem(unavailable)).toMatchObject({ code: "DEPENDENCY_UNAVAILABLE" });

    servePoints({ criteria: { x: () => problem(403, "ACCOUNT_CLOSED") } });
    expect(await readProblem(await seller.create([input(seller.connection.id)]))).toMatchObject({
      status: 403,
      code: "POINTS_LINK_REQUIRED",
    });
  });

  it("新しい出品を受け付けない接続先と、設定から消えた接続先を拒否する", async () => {
    const seller = await createSeller();
    const removed = await createConnection(seller.userId, { providerId: "points-removed" });
    servePoints();
    const closedEnv = {
      ...env,
      POINTS_PROVIDERS: env.POINTS_PROVIDERS.map((provider) => ({
        ...provider,
        acceptsNewAuctions: false,
      })),
    };
    const send = (id: string, bindings: Env) =>
      createApp().request(
        request("POST", "", seller.headers, { auctions: [input(id)] }, nanoid()),
        undefined,
        bindings,
        { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as never,
      );

    for (const response of [
      await send(seller.connection.id, closedEnv),
      await send(removed.id, env),
    ]) {
      expect(await readInputErrors(response)).toEqual([
        { field: "auctions.0.pointsConnectionId", code: "POINTS_PROVIDER_UNAVAILABLE" },
      ]);
    }
  });

  it("未ログインとIdempotency-Keyのない要求を拒否する", async () => {
    const seller = await createSeller();
    const body = { auctions: [input(seller.connection.id)] };
    expect((await exports.default.fetch(request("POST", "", undefined, body, "key"))).status).toBe(
      401,
    );
    expect(
      await readProblem(await exports.default.fetch(request("POST", "", seller.headers, body))),
    ).toMatchObject({ status: 400, code: "IDEMPOTENCY_KEY_REQUIRED" });
  });
});

// --------------------------------------------------

describe("updateAuction", () => {
  it("送った項目だけを変え、versionを1増やす", async () => {
    const seller = await createSeller();
    const before = await createScheduled(seller.userId, {
      description: "説明",
      externalUrls: ["https://example.com/"],
    });
    const endsAt = new Date(Date.now() + 3 * HOUR_MS);

    const data = await readData(
      await seller.update(before.id, {
        expectedVersion: 1,
        title: "変更後",
        endsAt: endsAt.toISOString(),
      }),
      200,
    );

    expect(data).toEqual({ auctionId: before.id, version: 2 });
    expect(await readAuction(before.id)).toEqual({
      ...before,
      title: "変更後",
      endsAt,
      version: 2,
      updatedAt: expect.any(Date),
    });
  });

  it("任意の項目を、nullで外す", async () => {
    const seller = await createSeller();
    const { id } = await createScheduled(seller.userId, {
      description: "説明",
      externalUrls: ["https://example.com/"],
      extensionThresholdSeconds: 60,
      extensionDurationSeconds: 60,
      maxExtensions: 1,
    });
    await seller.update(id, { expectedVersion: 1, buyNowPrice: "5" });

    const response = await seller.update(id, {
      expectedVersion: 2,
      description: null,
      externalUrls: null,
      buyNowPrice: null,
      extensionThresholdSeconds: null,
      extensionDurationSeconds: null,
      maxExtensions: null,
    });

    expect(response.status).toBe(200);
    expect(await readAuction(id)).toMatchObject({
      description: null,
      externalUrls: [],
      buyNowPriceTickCount: null,
      extensionThresholdSeconds: null,
      extensionDurationSeconds: null,
      maxExtensions: null,
    });
  });

  it("変えない項目と合わせて、作成時と同じ条件で検証する", async () => {
    const seller = await createSeller();
    const { id, endsAt } = await createScheduled(seller.userId, {
      extensionThresholdSeconds: 60,
      extensionDurationSeconds: 60,
      maxExtensions: 1,
    });

    expect(
      await readInputErrors(
        await seller.update(id, {
          expectedVersion: 1,
          startsAt: endsAt.toISOString(),
          maxExtensions: null,
          buyNowPrice: "0.5",
        }),
      ),
    ).toEqual([
      { field: "startsAt", code: "INVALID_PERIOD" },
      { field: "maxExtensions", code: "REQUIRED" },
      { field: "buyNowPrice", code: "PRICE_NOT_MULTIPLE_OF_TICK", packageTick: "1" },
    ]);
    expect(await readAuction(id)).toMatchObject({ version: 1, maxExtensions: 1 });
  });

  it("販売数量だけの編集でも、保存した評価軸の数を掛けた値の上限を検証する", async () => {
    const seller = await createSeller();
    const { id } = await createScheduled(seller.userId, {
      pointPackageComponents: Array.from({ length: 6 }, (_, index) => ({
        evaluationCriterionId: `c${index}`,
        weight: 1,
        minimumUnit: "1",
        buyNowEnabled: true,
        publicName: "軸",
      })),
    });

    expect(
      await readInputErrors(await seller.update(id, { expectedVersion: 1, quantity: 500 })),
    ).toEqual([{ field: "quantity", code: "OUT_OF_RANGE" }]);
  });

  it("即決価格だけの編集では、Pointsから取得せず、保存した即決の許可で判定する", async () => {
    const seller = await createSeller();
    const { requested } = servePoints();
    const component = {
      evaluationCriterionId: "x",
      weight: 1,
      minimumUnit: "0.5",
      buyNowEnabled: true,
      publicName: "軸",
    };
    const allowed = await createScheduled(seller.userId, { pointPackageComponents: [component] });
    const forbidden = await createScheduled(seller.userId, {
      pointPackageComponents: [{ ...component, buyNowEnabled: false }],
    });
    const change = { expectedVersion: 1, buyNowPrice: "2.5" };

    expect((await seller.update(allowed.id, change)).status).toBe(200);
    expect((await readAuction(allowed.id)).buyNowPriceTickCount!.toFixed()).toBe("5");
    expect(await readInputErrors(await seller.update(forbidden.id, change))).toEqual([
      { field: "buyNowPrice", code: "BUY_NOW_NOT_ALLOWED" },
    ]);
    expect(requested).toEqual([]);
  });

  it("入札ポイントを変えると、計算条件を置き換え、即決価格のポイント額を保つ", async () => {
    const seller = await createSeller();
    servePoints({
      packages: { p: item("p", [criterion("y", { minimumUnit: "0.5" })]) },
      criteria: { z: item("z", [criterion("z", { minimumUnit: "3", buyNowEnabled: false })]) },
    });
    const { id } = await createScheduled(seller.userId, { providerId: "points-old" });
    await seller.update(id, { expectedVersion: 1, buyNowPrice: "10" });

    const rejected = await seller.update(id, {
      expectedVersion: 2,
      pointsConnectionId: seller.connection.id,
      evaluationCriteria: [{ evaluationCriterionId: "z", weight: 1 }],
    });
    expect(await readInputErrors(rejected)).toEqual([
      { field: "buyNowPrice", code: "BUY_NOW_NOT_ALLOWED" },
      { field: "buyNowPrice", code: "PRICE_NOT_MULTIPLE_OF_TICK", packageTick: "3" },
    ]);

    const accepted = await seller.update(id, {
      expectedVersion: 2,
      pointsConnectionId: seller.connection.id,
      pointPackages: [{ pointPackageId: "p", weight: 1 }],
    });
    expect(accepted.status).toBe(200);
    const updated = await readAuction(id);
    expect(updated).toMatchObject({
      providerId: "points-local",
      packageNames: ["品目p"],
      pointPackageComponents: [{ evaluationCriterionId: "y", minimumUnit: "0.5" }],
    });
    expect(updated.buyNowPriceTickCount!.toFixed()).toBe("20");
  });

  it("名義とパッケージ・評価軸の片方だけを送ると、足りない項目を必須とする", async () => {
    const seller = await createSeller();
    const { id } = await createScheduled(seller.userId);
    expect(
      await readInputErrors(
        await seller.update(id, {
          expectedVersion: 1,
          evaluationCriteria: [{ evaluationCriterionId: "x", weight: 1 }],
        }),
      ),
    ).toEqual([{ field: "pointsConnectionId", code: "REQUIRED" }]);
    expect(
      await readInputErrors(
        await seller.update(id, { expectedVersion: 1, pointsConnectionId: seller.connection.id }),
      ),
    ).toEqual([{ field: "pointPackages", code: "REQUIRED" }]);
  });

  it("編集に使う名義の誤りを、作成と同じコードで返す", async () => {
    const seller = await createSeller();
    const other = await createSeller();
    const { id } = await createScheduled(seller.userId);
    servePoints({ criteria: { y: () => problem(500, "INTERNAL_ERROR") } });
    const change = (pointsConnectionId: string, evaluationCriterionIds: string[]) =>
      seller.update(id, {
        expectedVersion: 1,
        pointsConnectionId,
        evaluationCriteria: evaluationCriterionIds.map((evaluationCriterionId) => ({
          evaluationCriterionId,
          weight: 1,
        })),
      });

    expect(await readProblem(await change(other.connection.id, ["x"]))).toMatchObject({
      status: 403,
      code: "POINTS_LINK_REQUIRED",
    });
    expect(await readProblem(await change(seller.connection.id, ["y"]))).toMatchObject({
      status: 503,
      code: "DEPENDENCY_UNAVAILABLE",
    });
    expect(await readInputErrors(await change(seller.connection.id, ["missing"]))).toEqual([
      { field: "evaluationCriteria.0.evaluationCriterionId", code: "POINTS_ITEM_NOT_FOUND" },
    ]);
    expect(
      await readInputErrors(
        await change(
          seller.connection.id,
          Array.from({ length: 21 }, (_, index) => `c${index}`),
        ),
      ),
    ).toEqual([{ code: "TOO_MANY_POINTS_ITEMS" }]);
  });

  it("状態を確かめてから、expectedVersionを比べる", async () => {
    const seller = await createSeller();
    const started = { startsAt: new Date(Date.now() - 1000) };
    const codeOf = async (overrides: Partial<AuctionRow>) => {
      const { id } = await createScheduled(seller.userId, overrides);
      return (await readProblem(await seller.update(id, { expectedVersion: 9 }))).code;
    };

    expect(await codeOf({})).toBe("VERSION_CONFLICT");
    expect(await codeOf(started)).toBe("AUCTION_ALREADY_STARTED");
    expect(await codeOf({ ...started, status: "OPEN" })).toBe("AUCTION_ALREADY_STARTED");
    expect(await codeOf({ status: "CANCELLED" })).toBe("AUCTION_CANCELLED");
  });

  it.each([
    ["取消", { status: "CANCELLED" as const }, "AUCTION_CANCELLED"],
    ["開始", { status: "OPEN" as const }, "AUCTION_ALREADY_STARTED"],
    ["ほかの編集", { title: "先の編集", version: 2 }, "VERSION_CONFLICT"],
  ])("Pointsから取得する間に%sがあれば、変更せずに拒否する", async (_name, change, code) => {
    const seller = await createSeller();
    const { id } = await createScheduled(seller.userId);
    const points = createPointsServer();
    network.use(
      points.resource("QUERY", `${POINTS_PATHS.EVALUATION_CRITERION}/x`, async () => {
        await db.update(auction).set(change).where(eq(auction.id, id));
        await delay(1);
        return HttpResponse.json({ data: item("x", [criterion("x")]), meta: {} });
      }),
    );

    const response = await seller.update(id, {
      expectedVersion: 1,
      title: "後の編集",
      pointsConnectionId: seller.connection.id,
      evaluationCriteria: [{ evaluationCriterionId: "x", weight: 1 }],
    });

    expect(await readProblem(response)).toMatchObject({ status: 409, code });
    expect((await readAuction(id)).title).not.toBe("後の編集");
  });

  it("Pointsから取得する間に開始時刻が来たら、変更せずに拒否する", async () => {
    const seller = await createSeller();
    const startsAt = new Date(Date.now() + 150);
    const { id } = await createScheduled(seller.userId, { startsAt });
    const points = createPointsServer();
    network.use(
      points.resource("QUERY", `${POINTS_PATHS.EVALUATION_CRITERION}/x`, async () => {
        await delay(startsAt.getTime() - Date.now() + 50);
        return HttpResponse.json({ data: item("x", [criterion("x")]), meta: {} });
      }),
    );

    const response = await seller.update(id, {
      expectedVersion: 1,
      pointsConnectionId: seller.connection.id,
      evaluationCriteria: [{ evaluationCriterionId: "x", weight: 1 }],
    });

    expect(await readProblem(response)).toMatchObject({ code: "AUCTION_ALREADY_STARTED" });
    expect(await readAuction(id)).toMatchObject({ version: 1 });
  });

  it("作成者以外を403、存在しないオークションを404で拒否する", async () => {
    const seller = await createSeller();
    const admin = await createSeller({ role: APP_ADMIN_ROLE });
    const { id } = await createScheduled(seller.userId);
    const change = { expectedVersion: 1, title: "変更" };

    expect(await readProblem(await admin.update(id, change))).toMatchObject({
      status: 403,
      code: "PERMISSION_DENIED",
    });
    expect(await readProblem(await seller.update("unknown", change))).toMatchObject({
      status: 404,
      code: "RESOURCE_NOT_FOUND",
    });
  });
});

// --------------------------------------------------

describe("AuctionRoomへの知らせ", () => {
  it("作成・編集・取消を確定すると、開始時刻のアラームを設定・変更・削除する", async () => {
    const seller = await createSeller();
    servePoints();
    const startsAt = new Date(Date.now() + HOUR_MS);
    const [created] = await readData<AuctionVersion[]>(
      await seller.create([input(seller.connection.id, { startsAt: startsAt.toISOString() })]),
      201,
    );
    const { auctionId } = created!;
    await expect.poll(() => readAlarm(auctionId)).toBe(startsAt.getTime());

    const editedStartsAt = new Date(startsAt.getTime() + 1_000);
    await readData(
      await seller.update(auctionId, {
        expectedVersion: 1,
        startsAt: editedStartsAt.toISOString(),
      }),
      200,
    );
    await expect.poll(() => readAlarm(auctionId)).toBe(editedStartsAt.getTime());

    await readData(await seller.cancel(auctionId), 200);
    await expect.poll(() => readAlarm(auctionId)).toBeNull();
  });

  it("同じキーの再送では知らせない", async () => {
    const seller = await createSeller();
    servePoints();
    const auctions = [input(seller.connection.id)];
    const [created] = await readData<AuctionVersion[]>(await seller.create(auctions, "key"), 201);
    const { auctionId } = created!;
    await expect.poll(() => readAlarm(auctionId)).not.toBeNull();
    await runInDurableObject(env.AUCTION_ROOMS.getByName(auctionId), (_, { storage }) =>
      storage.deleteAlarm(),
    );

    const context = createExecutionContext();
    await worker.fetch(
      request("POST", "", seller.headers, { auctions }, "key") as Parameters<
        typeof worker.fetch
      >[0],
      env,
      context,
    );
    await waitOnExecutionContext(context);
    expect(await readAlarm(auctionId)).toBeNull();
  });
});

// --------------------------------------------------

describe("cancelAuction", () => {
  it("作成者が開始前のオークションを取り消す。通知は送らない", async () => {
    const seller = await createSeller();
    const before = await createScheduled(seller.userId);

    const data = await readData(await seller.cancel(before.id), 200);

    expect(data).toEqual({ auctionId: before.id, version: 2 });
    expect(await readAuction(before.id)).toEqual({
      ...before,
      status: "CANCELLED",
      version: 2,
      updatedAt: expect.any(Date),
    });
    expect(await listNotifications(seller.userId)).toEqual([]);
  });

  it("appAdminが開始前のオークションを取り消し、出品者へ知らせる", async () => {
    const seller = await createSeller();
    const admin = await createSeller({ role: APP_ADMIN_ROLE });
    // 開始の処理が遅れ、開始時刻を過ぎても`SCHEDULED`のオークションも対象とする。
    const { id } = await createScheduled(seller.userId, { startsAt: new Date(0) });

    expect((await admin.cancel(id)).status).toBe(200);

    expect(await readAuction(id)).toMatchObject({ status: "CANCELLED", version: 2 });
    expect(await listNotifications(seller.userId)).toMatchObject([
      { notificationType: "AUCTION_CANCELLED", target: { auctionId: id }, readAt: null },
    ]);

    expect(await readProblem(await admin.cancel(id))).toMatchObject({ code: "AUCTION_CANCELLED" });
    expect(await listNotifications(seller.userId)).toHaveLength(1);
  });

  it("状態を確かめてから保存するまでに編集されても、取り消す", async () => {
    const seller = await createSeller();
    const { id } = await createScheduled(seller.userId);
    /** 最初に読んだ直後に、ほかの編集が保存されるリポジトリ。 */
    class EditedAfterRead extends D1AuctionRepository {
      #isEdited = false;
      override async find(auctionId: string) {
        const found = await super.find(auctionId);
        if (!this.#isEdited) {
          await db.update(auction).set({ version: 2 }).where(eq(auction.id, auctionId));
          this.#isEdited = true;
        }
        return found;
      }
    }

    const cancelled = await cancelAuction(
      { ...createDependencies(env), auctions: new EditedAfterRead(db), waitUntil },
      { auctionId: id, operator: { userId: seller.userId, isAppAdmin: false } },
    );

    expect(cancelled).toEqual({ auctionId: id, version: 3 });
    expect(await readAuction(id)).toMatchObject({ status: "CANCELLED", version: 3 });
  });

  it("自分の出品を取り消したappAdminにも知らせる", async () => {
    const admin = await createSeller({ role: APP_ADMIN_ROLE });
    const { id } = await createScheduled(admin.userId);

    expect((await admin.cancel(id)).status).toBe(200);

    expect(await listNotifications(admin.userId)).toHaveLength(1);
  });

  it("appAdminが開催中のオークションを取り消し、AuctionRoomのアラームを消す", async () => {
    const seller = await createSeller();
    const admin = await createSeller({ role: APP_ADMIN_ROLE });
    const { id } = await auctionFactory.create({ sellerUserId: seller.userId });
    await auctionRooms.wake(id);

    expect(await readData(await admin.cancel(id), 200)).toEqual({ auctionId: id, version: 2 });

    expect(await readAuction(id)).toMatchObject({ status: "CANCELLED", version: 2 });
    expect(await readAlarm(id)).toBeNull();
    expect(await listNotifications(seller.userId)).toMatchObject([
      { notificationType: "AUCTION_CANCELLED" },
    ]);
  });

  it("操作者と状態に応じたコードで拒否する", async () => {
    const seller = await createSeller();
    const other = await createSeller();
    const admin = await createSeller({ role: APP_ADMIN_ROLE });
    const past = { startsAt: new Date(0), endsAt: new Date(1) };
    const codeOf = async (operator: typeof seller, overrides: Partial<AuctionRow>) => {
      const { id } = await createScheduled(seller.userId, overrides);
      const { status, code } = await readProblem(await operator.cancel(id));
      expect(await readAuction(id)).toMatchObject({ version: 1 });
      return [status, code];
    };

    expect(await codeOf(other, {})).toEqual([403, "PERMISSION_DENIED"]);
    expect(await codeOf(seller, { startsAt: new Date(0) })).toEqual([
      409,
      "AUCTION_ALREADY_STARTED",
    ]);
    expect(await codeOf(seller, { status: "OPEN" })).toEqual([409, "AUCTION_ALREADY_STARTED"]);
    expect(await codeOf(seller, { status: "CANCELLED" })).toEqual([409, "AUCTION_CANCELLED"]);
    expect(await codeOf(admin, { ...past, status: "OPEN" })).toEqual([409, "AUCTION_NOT_OPEN"]);
    expect((await seller.cancel("unknown")).status).toBe(404);
  });
});
