import BigNumber from "bignumber.js";
import { env, exports } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { nanoid } from "nanoid";
import { describe, expect, it } from "vite-plus/test";

import type { AuctionDetail, AuctionSummary, Bid } from "../../../shared/contracts/auctions.ts";
import type { PageResponse } from "../../../shared/contracts/responses.ts";
import type { PointPackageComponent } from "../../infrastructure/db/schema/auction.ts";
import { autoBid } from "../../infrastructure/db/schema/bid.ts";
import { watchlist } from "../../infrastructure/db/schema/watchlist.ts";
import { createSignedInUser, createUser } from "../../test/support/auth.ts";
import {
  auctionFactory,
  bidFactory,
  pointsConnectionFactory,
  settlementFactory,
} from "../../test/support/factories.ts";

/**
 * オークションの一覧・詳細・入札履歴のAPIを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#一覧と詳細のapi
 */

const db = drizzle(env.DB);

function query(path: string, body: object = {}, headers?: Headers) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Origin", env.APP_ORIGIN);
  requestHeaders.set("Content-Type", "application/json");
  return exports.default.fetch(
    new Request(`${env.APP_ORIGIN}/api/v1${path}`, {
      method: "QUERY",
      headers: requestHeaders,
      body: JSON.stringify(body),
    }),
  );
}

async function listAuctions(body: object, headers?: Headers) {
  const response = await query("/auctions", body, headers);
  expect(response.status).toBe(200);
  return response.json<PageResponse<AuctionSummary>>();
}

/** 条件に合うオークションのIDを、返された順に並べる。 */
async function searchIds(body: object, headers?: Headers) {
  const { data } = await listAuctions(body, headers);
  return data.map(({ auctionId }) => auctionId);
}

async function getAuction(auctionId: string, headers?: Headers) {
  const response = await query(`/auctions/${auctionId}`, {}, headers);
  expect(response.status).toBe(200);
  return (await response.json<{ data: AuctionDetail }>()).data;
}

function createComponent(overrides: Partial<PointPackageComponent> = {}): PointPackageComponent {
  return {
    evaluationCriterionId: nanoid(),
    weight: 1,
    minimumUnit: "1",
    buyNowEnabled: true,
    publicName: "貢献",
    ...overrides,
  };
}

/** ほかのテストのオークションを除いて検索するために、このテストだけの評価軸を作る。 */
function createSearchScope() {
  const component = createComponent();
  return {
    pointPackageComponents: [component],
    evaluationCriterionIds: [component.evaluationCriterionId],
  };
}

/** 支払名義の連携を持つ入札者を作る。 */
async function createBidder(name?: string) {
  const { userId, headers } = await createSignedInUser(name === undefined ? {} : { name });
  const { id: pointsConnectionId } = await pointsConnectionFactory.create({ userId });
  return { userId, headers, pointsConnectionId };
}

// --------------------------------------------------

describe("listAuctions", () => {
  it("公開する項目だけを返し、非公開の評価軸の名前をnullにする", async () => {
    const seller = await createUser({ name: "出品者" });
    const [publicCriterion, privateCriterion] = [
      createComponent({ weight: 3 }),
      createComponent({ weight: 2, publicName: null }),
    ];
    const auction = await auctionFactory.create({
      sellerUserId: seller.id,
      title: "手作りの棚",
      description: `${"😀".repeat(199)}棚です`,
      packageNames: ["公開パッケージ"],
      pointPackageComponents: [publicCriterion, privateCriterion],
      quantity: 4,
      currentPrice: new BigNumber("123456789012345678901234567890.1234"),
      buyNowPriceTickCount: new BigNumber(10),
      startsAt: new Date("2026-12-01T00:00:00.000Z"),
      endsAt: new Date("2030-01-01T00:00:00.000Z"),
    });

    const { data, meta } = await listAuctions({ q: auction.id });

    expect(data).toEqual([
      {
        auctionId: auction.id,
        title: "手作りの棚",
        descriptionSummary: `${"😀".repeat(199)}棚`,
        seller: { userId: seller.id, name: "出品者" },
        status: "OPEN",
        startsAt: "2026-12-01T00:00:00.000Z",
        endsAt: "2030-01-01T00:00:00.000Z",
        quantity: 4,
        components: [
          {
            evaluationCriterionId: publicCriterion.evaluationCriterionId,
            name: "貢献",
            weight: 3,
          },
          {
            evaluationCriterionId: privateCriterion.evaluationCriterionId,
            name: null,
            weight: 2,
          },
        ],
        currentPrice: "123456789012345678901234567890.1234",
        hasBuyNowPrice: true,
        isWatched: null,
      },
    ]);
    expect(meta).toEqual({
      requestId: expect.any(String),
      page: 1,
      pageSize: 20,
      hasPrevious: false,
      hasNext: false,
    });
  });

  it("説明と即決価格がないオークションでは、要約をnull、即決価格の有無をfalseにする", async () => {
    const { id: sellerUserId } = await createUser();
    const { id } = await auctionFactory.create({ sellerUserId });

    const { data } = await listAuctions({ q: id });

    expect(data[0]).toMatchObject({
      descriptionSummary: null,
      hasBuyNowPrice: false,
      currentPrice: "0",
    });
  });

  it("作成日時の新しい順に20件ずつ、同じ日時があっても重複と漏れなく返す", async () => {
    const { id: sellerUserId } = await createUser();
    const { evaluationCriterionIds, ...terms } = createSearchScope();
    const create = (createdAt: Date) =>
      auctionFactory.create({ sellerUserId, createdAt, ...terms });
    const oldest = await create(new Date("2026-01-01T00:00:00Z"));
    const newest = await create(new Date("2026-03-01T00:00:00Z"));
    const sameTime = await Promise.all(
      Array.from({ length: 20 }, () => create(new Date("2026-02-01T00:00:00Z"))),
    );

    const first = await listAuctions({ evaluationCriterionIds });
    const second = await listAuctions({ evaluationCriterionIds, page: 2 });

    expect(first.meta).toMatchObject({ page: 1, hasPrevious: false, hasNext: true });
    expect(second.meta).toMatchObject({ page: 2, hasPrevious: true, hasNext: false });
    const ids = [...first.data, ...second.data].map(({ auctionId }) => auctionId);
    expect(first.data).toHaveLength(20);
    expect(ids[0]).toBe(newest.id);
    expect(ids.at(-1)).toBe(oldest.id);
    expect(ids.toSorted()).toEqual([oldest, newest, ...sameTime].map(({ id }) => id).toSorted());
  });

  it("該当する件数を超えたページでは、空の配列を返す", async () => {
    const { data, meta } = await listAuctions({ page: Number.MAX_SAFE_INTEGER });
    expect(data).toEqual([]);
    expect(meta).toMatchObject({
      page: Number.MAX_SAFE_INTEGER,
      hasPrevious: true,
      hasNext: false,
    });
  });

  it("タイトル・説明・オークションID・出品者の表示名を、部分一致で検索する", async () => {
    const keyword = nanoid();
    const [seller, matchedSeller] = await Promise.all([
      createUser(),
      createUser({ name: `店主${keyword}さん` }),
    ]);
    const matched = await Promise.all([
      auctionFactory.create({ sellerUserId: seller.id, title: `棚${keyword}です` }),
      auctionFactory.create({ sellerUserId: seller.id, description: `説明\n${keyword}です` }),
      auctionFactory.create({ sellerUserId: seller.id, id: `a${keyword}z` }),
      auctionFactory.create({ sellerUserId: matchedSeller.id }),
      auctionFactory.create({ sellerUserId: seller.id }),
    ]);

    const ids = await searchIds({ q: `  ${keyword}\n` });

    expect(ids.toSorted()).toEqual(
      matched
        .slice(0, 4)
        .map(({ id }) => id)
        .toSorted(),
    );
  });

  it.each([
    ["%は文字として扱う", "50%引き", "50円引き", "50%引"],
    ["_は文字として扱う", "part_a", "partxa", "part_"],
    ["\\は文字として扱う", "a\\b", "a%b", "a\\b"],
    ["引用符は文字として扱う", "it's", "its", "it's"],
    ["英字の大小を区別しない", "Oak Shelf", "Oak Desk", "oAK sHELF"],
    ["ASCII以外の大小は区別する", "éclair", "Éclair", "éclair"],
    ["合成前の文字でも一致する", "がくぶち", "かくぶち", "がくぶち".normalize("NFD")],
  ])("検索語の%s", async (_, matchedTitle, otherTitle, q) => {
    const { id: sellerUserId } = await createUser();
    const { evaluationCriterionIds, ...terms } = createSearchScope();
    const [matched] = await Promise.all([
      auctionFactory.create({ sellerUserId, title: matchedTitle, ...terms }),
      auctionFactory.create({ sellerUserId, title: otherTitle, ...terms }),
    ]);

    expect(await searchIds({ q, evaluationCriterionIds })).toEqual([matched.id]);
  });

  it("状態・時刻の範囲・評価軸のどの条件にも合うオークションだけに絞る", async () => {
    const { id: sellerUserId } = await createUser();
    const [first, second, unrelated] = [createComponent(), createComponent(), createComponent()];
    const base = {
      sellerUserId,
      status: "OPEN" as const,
      startsAt: new Date("2026-05-01T00:00:00Z"),
      endsAt: new Date("2026-06-01T00:00:00Z"),
      pointPackageComponents: [unrelated, first],
    };
    const matched = await Promise.all([
      auctionFactory.create(base),
      auctionFactory.create({
        ...base,
        status: "SCHEDULED",
        pointPackageComponents: [second],
      }),
    ]);
    await Promise.all([
      auctionFactory.create({ ...base, status: "CLOSING" }),
      auctionFactory.create({ ...base, status: "CANCELLED" }),
      auctionFactory.create({ ...base, startsAt: new Date("2026-04-30T23:59:59.999Z") }),
      auctionFactory.create({ ...base, startsAt: new Date("2026-05-01T00:00:00.001Z") }),
      auctionFactory.create({ ...base, endsAt: new Date("2026-05-31T23:59:59.999Z") }),
      auctionFactory.create({ ...base, endsAt: new Date("2026-06-01T00:00:00.001Z") }),
      auctionFactory.create({ ...base, pointPackageComponents: [unrelated] }),
    ]);

    const ids = await searchIds({
      statuses: ["OPEN", "SCHEDULED"],
      startsFrom: "2026-05-01T09:00:00+09:00",
      startsTo: "2026-05-01T00:00:00Z",
      endsFrom: "2026-06-01T00:00:00Z",
      endsTo: "2026-06-01T00:00:00Z",
      evaluationCriterionIds: [first.evaluationCriterionId, second.evaluationCriterionId],
    });

    expect(ids.toSorted()).toEqual(matched.map(({ id }) => id).toSorted());
  });

  it("終了したオークションを含む状態の組でも、指定した状態だけに絞る", async () => {
    const { id: sellerUserId } = await createUser();
    const { evaluationCriterionIds, ...terms } = createSearchScope();
    for (const status of ["SCHEDULED", "OPEN", "CLOSING", "CANCELLED"] as const) {
      await auctionFactory.create({ sellerUserId, status, ...terms });
    }

    const { data } = await listAuctions({
      evaluationCriterionIds,
      statuses: ["CANCELLED", "CLOSING"],
    });

    expect(data.map(({ status }) => status).toSorted()).toEqual(["CANCELLED", "CLOSING"]);
  });

  it("終了時刻を過ぎても、保存した状態で返し、保存した状態で絞り込む", async () => {
    const { id: sellerUserId } = await createUser();
    const { evaluationCriterionIds, ...terms } = createSearchScope();
    await auctionFactory.create({
      sellerUserId,
      ...terms,
      startsAt: new Date("2026-01-01T00:00:00Z"),
      endsAt: new Date("2026-01-02T00:00:00Z"),
    });

    const { data } = await listAuctions({ evaluationCriterionIds, statuses: ["OPEN"] });

    expect(data.map(({ status }) => status)).toEqual(["OPEN"]);
  });

  it("現在価格の範囲を、桁を落とさずに両端を含めて絞り込む", async () => {
    const { id: sellerUserId } = await createUser();
    const { evaluationCriterionIds, ...terms } = createSearchScope();
    const prices = [
      "0",
      "0.0001",
      "9.5",
      "10",
      "10.05",
      "10.5",
      "900719925474.0991",
      "900719925474.0992",
      "123456789012345678901234567890.1234",
      "123456789012345678901234567890.1235",
    ];
    for (const price of prices) {
      await auctionFactory.create({ sellerUserId, ...terms, currentPrice: new BigNumber(price) });
    }
    const searchPrices = async (range: object) => {
      const { data } = await listAuctions({ evaluationCriterionIds, ...range });
      return data.map(({ currentPrice }) => currentPrice).toReversed();
    };

    expect(await searchPrices({ currentPriceMax: "-0.0" })).toEqual(["0"]);
    expect(await searchPrices({ currentPriceMin: "0.0001", currentPriceMax: "10.0" })).toEqual([
      "0.0001",
      "9.5",
      "10",
    ]);
    expect(await searchPrices({ currentPriceMin: "10.0500", currentPriceMax: "99" })).toEqual([
      "10.05",
      "10.5",
    ]);
    expect(
      await searchPrices({
        currentPriceMin: "900719925474.0992",
        currentPriceMax: "123456789012345678901234567890.1234",
      }),
    ).toEqual(["900719925474.0992", "123456789012345678901234567890.1234"]);
  });

  it("本人のウォッチリストにあるかを返し、ウォッチリストだけに絞り込む", async () => {
    const [seller, viewer, other] = await Promise.all([
      createUser(),
      createSignedInUser(),
      createSignedInUser(),
    ]);
    const { evaluationCriterionIds, ...terms } = createSearchScope();
    const [watched, watchedByOther] = await Promise.all([
      auctionFactory.create({ sellerUserId: seller.id, ...terms }),
      auctionFactory.create({ sellerUserId: seller.id, ...terms }),
    ]);
    await db.insert(watchlist).values([
      { userId: viewer.userId, auctionId: watched.id, createdAt: new Date() },
      { userId: other.userId, auctionId: watchedByOther.id, createdAt: new Date() },
    ]);

    const { data } = await listAuctions({ evaluationCriterionIds }, viewer.headers);

    expect(new Map(data.map(({ auctionId, isWatched }) => [auctionId, isWatched]))).toEqual(
      new Map([
        [watched.id, true],
        [watchedByOther.id, false],
      ]),
    );
    expect(await searchIds({ watchedOnly: true }, viewer.headers)).toEqual([watched.id]);
  });

  it("ログインせずにウォッチリストで絞り込むと、認証を求める", async () => {
    const response = await query("/auctions", { watchedOnly: true });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "AUTHENTICATION_REQUIRED" });
  });

  it("空の配列は、条件を指定しない場合と同じに扱う", async () => {
    const { id: sellerUserId } = await createUser();
    const { id } = await auctionFactory.create({ sellerUserId });
    expect(await searchIds({ q: id, statuses: [], evaluationCriterionIds: [] })).toEqual([id]);
  });

  it.each([
    [{ q: " \n " }, "q", "INVALID_LENGTH"],
    [{ q: "あ".repeat(101) }, "q", "INVALID_LENGTH"],
    [{ page: 0 }, "page", "OUT_OF_RANGE"],
    [{ statuses: ["DRAFT"] }, "statuses.0", "INVALID_TYPE"],
    [{ startsFrom: "2026-02-30T00:00:00Z" }, "startsFrom", "INVALID_FORMAT"],
    [{ currentPriceMin: "1e3" }, "currentPriceMin", "INVALID_AMOUNT"],
    [{ currentPriceMax: 10 }, "currentPriceMax", "INVALID_TYPE"],
  ])("条件に合わない入力 %j を拒否する", async (body, field, code) => {
    const response = await query("/auctions", body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({
      code: "VALIDATION_FAILED",
      errors: [{ field, code }],
    });
  });
});

// --------------------------------------------------

describe("getAuction", () => {
  it("公開する項目だけを返し、ログインしていなければviewerをnullにする", async () => {
    const seller = await createUser({ name: "出品者" });
    const [x, y] = [
      createComponent({ weight: 3, minimumUnit: "0.1" }),
      createComponent({ weight: 2, minimumUnit: "0.05", publicName: null }),
    ];
    const auction = await auctionFactory.create({
      sellerUserId: seller.id,
      title: "手作りの棚",
      description: "一点物です。",
      externalUrls: ["https://example.com/shelf"],
      packageNames: ["公開パッケージ"],
      pointPackageComponents: [x, y],
      quantity: 5,
      buyNowPriceTickCount: new BigNumber(25),
      currentPrice: new BigNumber("1.5"),
      extensionThresholdSeconds: 60,
      extensionDurationSeconds: 120,
      maxExtensions: 3,
      extensionCount: 1,
      version: 7,
      startsAt: new Date("2026-12-01T00:00:00.000Z"),
      endsAt: new Date("2030-01-01T00:00:00.000Z"),
    });
    const bidder = await createBidder("入札者");
    await bidFactory.create({
      auctionId: auction.id,
      pointsConnectionId: bidder.pointsConnectionId,
      priceTickCount: new BigNumber(3),
      quantity: 5,
      reachedSequence: 1,
    });
    await db.insert(autoBid).values({
      auctionId: auction.id,
      userId: bidder.userId,
      autoBidMaxTickCount: new BigNumber(20),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    expect(await getAuction(auction.id)).toEqual({
      auctionId: auction.id,
      title: "手作りの棚",
      description: "一点物です。",
      externalUrls: ["https://example.com/shelf"],
      seller: { userId: seller.id, name: "出品者" },
      providerId: "points-local",
      providerDisplayName: env.POINTS_PROVIDERS[0]!.displayName,
      status: "OPEN",
      version: 7,
      startsAt: "2026-12-01T00:00:00.000Z",
      endsAt: "2030-01-01T00:00:00.000Z",
      extensionThresholdSeconds: 60,
      extensionDurationSeconds: 120,
      maxExtensions: 3,
      extensionCount: 1,
      packageNames: ["公開パッケージ"],
      components: [
        {
          evaluationCriterionId: x.evaluationCriterionId,
          name: "貢献",
          weight: 3,
          minimumUnit: "0.1",
        },
        {
          evaluationCriterionId: y.evaluationCriterionId,
          name: null,
          weight: 2,
          minimumUnit: "0.05",
        },
      ],
      packageTick: "0.5",
      currentPrice: "1.5",
      buyNowPrice: "12.5",
      quantity: 5,
      remainingQuantity: 5,
      buyNowPending: false,
      bidders: [{ userId: bidder.userId, name: "入札者", priceTickCount: "3", quantity: 5 }],
      viewer: null,
    });
  });

  it("即決価格・延長・説明がないオークションでは、該当する項目をnullにする", async () => {
    const { id: sellerUserId } = await createUser();
    const { id } = await auctionFactory.create({ sellerUserId, status: "CANCELLED" });

    expect(await getAuction(id)).toMatchObject({
      status: "CANCELLED",
      description: null,
      externalUrls: [],
      buyNowPrice: null,
      extensionThresholdSeconds: null,
      extensionDurationSeconds: null,
      maxExtensions: null,
      extensionCount: 0,
      currentPrice: "0",
      bidders: [],
    });
  });

  it("入札者ごとの現在の入札を、額の高い順、同じ額なら今の数量で先に到達した順に返す", async () => {
    const { id: sellerUserId } = await createUser();
    const auction = await auctionFactory.create({ sellerUserId, quantity: 10 });
    const [raised, resent, changed, first, huge] = await Promise.all(
      Array.from({ length: 5 }, () => createBidder()),
    );
    // [入札者, 額, 数量]を、到達した順に並べる。
    const bids = [
      [resent, "10", 1],
      [changed, "10", 1],
      [first, "10", 1],
      [raised, "2", 1],
      // 数量を変えると、同じ額でも到達した順が後になる。
      [changed, "10", 2],
      // 同じ額と数量で入札し直しても、到達した順は変わらない。
      [resent, "10", 1],
      [raised, "9", 1],
      // 後から同じ額へ上げると、先に到達した全員より後になる。
      [raised, "10", 1],
      [huge, "123456789012345678901234567890123", 1],
    ] as const;
    for (const [index, [bidder, priceTickCount, quantity]] of bids.entries()) {
      await bidFactory.create({
        auctionId: auction.id,
        pointsConnectionId: bidder!.pointsConnectionId,
        priceTickCount: new BigNumber(priceTickCount),
        quantity,
        reachedSequence: index + 1,
      });
    }

    const { bidders } = await getAuction(auction.id);

    expect(bidders).toMatchObject([
      {
        userId: huge!.userId,
        priceTickCount: "123456789012345678901234567890123",
        quantity: 1,
      },
      { userId: resent!.userId, priceTickCount: "10", quantity: 1 },
      { userId: first!.userId, priceTickCount: "10", quantity: 1 },
      { userId: changed!.userId, priceTickCount: "10", quantity: 2 },
      { userId: raised!.userId, priceTickCount: "10", quantity: 1 },
    ]);
  });

  it("501人が何度も入札したオークションでも、全員の現在の入札を返す", async () => {
    const { id: sellerUserId } = await createUser();
    const auction = await auctionFactory.create({ sellerUserId, quantity: 500 });
    const prefix = nanoid();
    const numbers = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 501)";
    await env.DB.batch([
      env.DB.prepare(
        `${numbers} INSERT INTO user (id, name, email, email_verified, profile_status, external_accounts, created_at, updated_at)
         SELECT ?1 || i, 'bidder' || i, ?1 || i || '@users.invalid', 0, 'ACTIVE', '[]', 0, 0 FROM n`,
      ).bind(prefix),
      env.DB.prepare(
        `${numbers} INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at)
         SELECT ?1 || i, ?1 || i, 'points-local', ?1 || i, 0, 0 FROM n`,
      ).bind(prefix),
      ...[0, 1, 2].map((round) =>
        env.DB.prepare(
          `${numbers} INSERT INTO bid (auction_id, points_connection_id, bid_type, quantity, price_tick_count, reached_sequence, bid_at)
           SELECT ?2, ?1 || i, 'AUTO', 1, CAST(i + ?3 AS TEXT), i + ?3 * 501, 0 FROM n`,
        ).bind(prefix, auction.id, round),
      ),
    ]);

    const { bidders } = await getAuction(auction.id);

    expect(bidders).toEqual(
      Array.from({ length: 501 }, (_, index) => 501 - index).map((i) => ({
        userId: `${prefix}${i}`,
        name: `bidder${i}`,
        priceTickCount: `${i + 2}`,
        quantity: 1,
      })),
    );
  });

  it("即時購入で確保した数量と売れた数量を、残数量から除く", async () => {
    const { id: sellerUserId } = await createUser();
    const { pointsConnectionId } = await createBidder();
    const auction = await auctionFactory.create({
      sellerUserId,
      quantity: 10,
      buyNowPriceTickCount: new BigNumber(5),
    });
    const buy = (quantity: number, status: "SETTLED" | "SETTLEMENT_FAILED" | "FAILED_RESTORED") =>
      settlementFactory.create({ auctionId: auction.id, pointsConnectionId, quantity, status });
    await buy(1, "SETTLED");
    await buy(2, "SETTLEMENT_FAILED");
    await buy(4, "FAILED_RESTORED");
    expect(await getAuction(auction.id)).toMatchObject({
      quantity: 10,
      remainingQuantity: 7,
      buyNowPending: false,
    });

    await settlementFactory.create({ auctionId: auction.id, pointsConnectionId, quantity: 3 });
    expect(await getAuction(auction.id)).toMatchObject({
      remainingQuantity: 4,
      buyNowPending: true,
    });
  });

  it("終了時の精算は、残数量と即時購入の結果待ちに影響しない", async () => {
    const { id: sellerUserId } = await createUser();
    const auction = await auctionFactory.create({ sellerUserId, quantity: 3, status: "CLOSING" });
    await settlementFactory.create({ auctionId: auction.id });

    expect(await getAuction(auction.id)).toMatchObject({
      remainingQuantity: 3,
      buyNowPending: false,
    });
  });

  it("自動入札の上限・支払名義・ウォッチリストを、本人だけに返す", async () => {
    const { id: sellerUserId } = await createUser();
    const auction = await auctionFactory.create({ sellerUserId });
    const [bidder, visitor] = await Promise.all([createBidder(), createBidder()]);
    await bidFactory.create({
      auctionId: auction.id,
      pointsConnectionId: bidder.pointsConnectionId,
      reachedSequence: 1,
    });
    await db.insert(autoBid).values({
      auctionId: auction.id,
      userId: bidder.userId,
      autoBidMaxTickCount: new BigNumber("12345678901234567890"),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await db
      .insert(watchlist)
      .values({ userId: bidder.userId, auctionId: auction.id, createdAt: new Date() });

    expect((await getAuction(auction.id, bidder.headers)).viewer).toEqual({
      autoBidMaxTickCount: "12345678901234567890",
      pointsConnectionId: bidder.pointsConnectionId,
      isWatched: true,
    });
    expect((await getAuction(auction.id, visitor.headers)).viewer).toEqual({
      autoBidMaxTickCount: null,
      pointsConnectionId: null,
      isWatched: false,
    });
  });

  it("即時購入だけの購入者の支払名義は、不成立の場合を除いて固定したものとして返す", async () => {
    const { id: sellerUserId } = await createUser();
    const auction = await auctionFactory.create({ sellerUserId, quantity: 2 });
    const [restored, settled] = await Promise.all([createBidder(), createBidder()]);
    await settlementFactory.create({
      auctionId: auction.id,
      pointsConnectionId: restored.pointsConnectionId,
      quantity: 1,
      status: "FAILED_RESTORED",
    });
    await settlementFactory.create({
      auctionId: auction.id,
      pointsConnectionId: settled.pointsConnectionId,
      quantity: 1,
      status: "SETTLED",
    });

    expect((await getAuction(auction.id, restored.headers)).viewer!.pointsConnectionId).toBeNull();
    expect((await getAuction(auction.id, settled.headers)).viewer!.pointsConnectionId).toBe(
      settled.pointsConnectionId,
    );
  });

  it("退会した出品者と入札者を、退会後の表示名で返す", async () => {
    const closed = { name: "仮ユーザー", profileStatus: "CLOSED" as const };
    const [seller, bidder] = await Promise.all([createUser(closed), createUser(closed)]);
    const { id: pointsConnectionId } = await pointsConnectionFactory.create({
      userId: bidder.id,
      accessToken: null,
      refreshToken: null,
    });
    const auction = await auctionFactory.create({ sellerUserId: seller.id });
    await bidFactory.create({ auctionId: auction.id, pointsConnectionId, reachedSequence: 1 });

    const { seller: shownSeller, bidders } = await getAuction(auction.id);

    expect(shownSeller).toEqual({ userId: seller.id, name: "仮ユーザー" });
    expect(bidders).toMatchObject([{ userId: bidder.id, name: "仮ユーザー" }]);
  });

  it("設定から消えた接続先は、表示名の代わりにproviderIdを返す", async () => {
    const { id: sellerUserId } = await createUser();
    const { id } = await auctionFactory.create({ sellerUserId, providerId: "points-removed" });
    expect(await getAuction(id)).toMatchObject({
      providerId: "points-removed",
      providerDisplayName: "points-removed",
    });
  });

  it("存在しないオークションでは404を返す", async () => {
    const response = await query(`/auctions/${nanoid()}`);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ code: "RESOURCE_NOT_FOUND" });
  });
});

// --------------------------------------------------

describe("listBids", () => {
  it("入札履歴を、新しい順に20件ずつ返す", async () => {
    const { id: sellerUserId } = await createUser();
    const [auction, otherAuction] = await Promise.all([
      auctionFactory.create({ sellerUserId }),
      auctionFactory.create({ sellerUserId }),
    ]);
    const { userId, pointsConnectionId } = await createBidder("入札者");
    await bidFactory.create({ auctionId: otherAuction.id, pointsConnectionId });
    for (let reachedSequence = 1; reachedSequence <= 21; reachedSequence += 1) {
      await bidFactory.create({
        auctionId: auction.id,
        pointsConnectionId,
        reachedSequence,
        priceTickCount: new BigNumber(reachedSequence * 10),
        quantity: 2,
        bidType: reachedSequence === 21 ? "AUTO" : "MANUAL",
        bidAt: new Date("2026-12-01T00:00:00.000Z"),
      });
    }

    const listBids = async (page: number) => {
      const response = await query(`/auctions/${auction.id}/bids`, { page });
      expect(response.status).toBe(200);
      return response.json<PageResponse<Bid>>();
    };
    const [first, second] = [await listBids(1), await listBids(2)];

    expect(first.data[0]).toEqual({
      userId,
      name: "入札者",
      reachedSequence: 21,
      priceTickCount: "210",
      quantity: 2,
      bidType: "AUTO",
      bidAt: "2026-12-01T00:00:00.000Z",
    });
    expect([...first.data, ...second.data].map(({ reachedSequence }) => reachedSequence)).toEqual(
      Array.from({ length: 21 }, (_, index) => 21 - index),
    );
    expect(first.meta).toMatchObject({ pageSize: 20, hasPrevious: false, hasNext: true });
    expect(second.meta).toMatchObject({ pageSize: 20, hasPrevious: true, hasNext: false });
  });

  it("入札がないオークションでは空の配列、存在しないオークションでは404を返す", async () => {
    const { id: sellerUserId } = await createUser();
    const { id } = await auctionFactory.create({ sellerUserId });

    const response = await query(`/auctions/${id}/bids`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: [], meta: { hasNext: false } });
    expect((await query(`/auctions/${nanoid()}/bids`)).status).toBe(404);
  });
});
