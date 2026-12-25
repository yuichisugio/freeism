import { env, exports } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { HttpResponse } from "msw";
import { nanoid } from "nanoid";
import { describe, expect, it, vi } from "vite-plus/test";

import type { AuctionVersion } from "../../../shared/contracts/auction-inputs.ts";
import type { AuctionImportPreview } from "../../../shared/contracts/auction-imports.ts";
import type { ProblemDetails } from "../../../shared/contracts/problem-details.ts";
import { auction } from "../../infrastructure/db/schema/auction.ts";
import { createSignedInUser } from "../../test/support/auth.ts";
import { pointsConnectionFactory } from "../../test/support/factories.ts";
import { useMockNetwork } from "../../test/support/login-providers.ts";
import { createPointsServer, problem } from "../../test/support/oauth-server.ts";

/**
 * CSV出品の検証と確定のAPIを確かめる。
 * CSVの構文とセルの書式は、`http/csv/auction-csv.test.ts`で確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csv出品
 */

const db = drizzle(env.DB);
const network = useMockNetwork();
const HOUR_MS = 60 * 60 * 1000;

type Json = Record<string, unknown>;

/** 出品者と有効なPoints連携を作り、CSV出品のAPIを呼ぶ関数を返す。 */
async function createSeller() {
  const { userId, headers } = await createSignedInUser();
  const connect = (overrides: Json = {}) =>
    pointsConnectionFactory.create({
      userId,
      accessTokenExpiresAt: new Date(Date.now() + HOUR_MS),
      ...overrides,
    });
  return {
    userId,
    headers,
    connect,
    connection: await connect(),
    preview: (csv: string) =>
      exports.default.fetch(request("QUERY", "/preview", headers, { file: csv })),
    import: (csv: string, validationHash: string, idempotencyKey: string = nanoid()) =>
      exports.default.fetch(
        request("POST", "", headers, { file: csv, validationHash }, idempotencyKey),
      ),
  };
}

function request(
  method: string,
  path: string,
  headers: Headers | undefined,
  { file, validationHash }: { file?: string | Uint8Array<ArrayBuffer>; validationHash?: string },
  idempotencyKey?: string,
) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Origin", env.APP_ORIGIN);
  if (idempotencyKey) requestHeaders.set("Idempotency-Key", idempotencyKey);
  const body = new FormData();
  if (file !== undefined) body.set("file", new File([file], "auctions.csv"));
  if (validationHash !== undefined) body.set("validationHash", validationHash);
  return new Request(`${env.APP_ORIGIN}/api/v1/auctions/import${path}`, {
    method,
    headers: requestHeaders,
    body,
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

/**
 * Pointsにあるパッケージと評価軸を用意し、取得された項目のIDを`requested`に記録する。
 * `missing`には404を返す。
 */
function servePoints({
  packages = {},
  criteria = {},
}: { packages?: Record<string, Json>; criteria?: Record<string, Json> } = {}) {
  const points = createPointsServer();
  const requested: string[] = [];
  const serve = (path: string, items: Record<string, Json | undefined>) =>
    Object.entries(items).map(([id, found]) =>
      points.resource("QUERY", `/api/v1/${path}/${id}`, () => {
        requested.push(id);
        return found
          ? HttpResponse.json({ data: found, meta: {} })
          : problem(404, "RESOURCE_NOT_FOUND");
      }),
    );
  network.use(
    ...points.handlers,
    ...serve("point-packages", packages),
    ...serve("evaluation-criteria", {
      x: item("x", [criterion("x")]),
      missing: undefined,
      ...criteria,
    }),
  );
  return requested;
}

/** 評価軸`x`だけで入札する、必須の項目だけの行に`overrides`を足す。 */
function cells(pointsConnectionId: string, overrides: Record<string, string> = {}) {
  return {
    title: "商品",
    pointsConnectionId,
    evaluationCriteria: "x",
    quantity: "1",
    startsAt: new Date(Date.now() + HOUR_MS).toISOString(),
    endsAt: new Date(Date.now() + 2 * HOUR_MS).toISOString(),
    ...overrides,
  };
}

function toCsv(...rows: Partial<Record<string, string>>[]): string {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return [
    columns.join(","),
    ...rows.map((row) => columns.map((column) => `"${row[column] ?? ""}"`).join(",")),
  ].join("\n");
}

function listAuctionsOf(sellerUserId: string) {
  return db.select().from(auction).where(eq(auction.sellerUserId, sellerUserId));
}

async function readData<Data>(response: Response, status: number) {
  expect(response.status).toBe(status);
  return (await response.json<{ data: Data }>()).data;
}

async function readPreview(response: Response) {
  return readData<AuctionImportPreview>(response, 200);
}

/** 失敗の応答の、コードと、説明を除いた入力の誤り。 */
async function readProblem(response: Response) {
  const { status, code, errors } = await response.json<ProblemDetails>();
  expect(response.status).toBe(status);
  return { status, code, errors: errors?.map(({ message: _message, ...error }) => error) };
}

async function readInputErrors(response: Response) {
  const { code, errors } = await readProblem(response);
  expect(code).toBe("VALIDATION_FAILED");
  return errors;
}

// --------------------------------------------------

describe("previewAuctionImport", () => {
  it("Pointsから求めた条件を加えて、行の順に返す。何も保存しない", async () => {
    const seller = await createSeller();
    servePoints({
      packages: {
        p: item("p", [
          criterion("x", { weight: 3, minimumUnit: "0.1" }),
          criterion("y", { weight: 2, minimumUnit: "0.05", isPublic: false, name: "非公開" }),
        ]),
      },
    });
    const first = cells(seller.connection.id, {
      title: " 商品1 ",
      description: "説明",
      evaluationCriteria: "",
      pointPackages: "p",
      quantity: "3",
      buyNowPrice: "10.0",
      extensionThresholdSeconds: "60",
      extensionDurationSeconds: "120",
      maxExtensions: "5",
    });
    const second = cells(seller.connection.id, { title: "商品2" });

    const response = await seller.preview(toCsv(first, second));

    expect(response.headers.get("Accept-Query")).toBe("multipart/form-data");
    expect(await readPreview(response)).toEqual({
      validationHash: expect.stringMatching(/./),
      rows: [
        {
          row: 2,
          title: "商品1",
          hasDescription: true,
          quantity: 3,
          startsAt: first.startsAt,
          endsAt: first.endsAt,
          buyNowPrice: "10",
          extensionThresholdSeconds: 60,
          extensionDurationSeconds: 120,
          maxExtensions: 5,
          pointsConnectionId: seller.connection.id,
          providerDisplayName: env.POINTS_PROVIDERS[0]!.displayName,
          packageNames: ["品目p"],
          components: [
            { evaluationCriterionId: "x", name: "軸x", weight: 3, minimumUnit: "0.1" },
            { evaluationCriterionId: "y", name: null, weight: 2, minimumUnit: "0.05" },
          ],
          // Xの0.1とYの0.05を、3対2で同時に満たす最小の刻み。
          packageTick: "0.5",
        },
        {
          row: 3,
          title: "商品2",
          hasDescription: false,
          quantity: 1,
          startsAt: second.startsAt,
          endsAt: second.endsAt,
          buyNowPrice: null,
          extensionThresholdSeconds: null,
          extensionDurationSeconds: null,
          maxExtensions: null,
          pointsConnectionId: seller.connection.id,
          providerDisplayName: env.POINTS_PROVIDERS[0]!.displayName,
          packageNames: [],
          components: [{ evaluationCriterionId: "x", name: "軸x", weight: 1, minimumUnit: "1" }],
          packageTick: "1",
        },
      ],
    });
    expect(await listAuctionsOf(seller.userId)).toEqual([]);
  });

  it("Pointsの情報と照らした全行の誤りを、行番号と列名を付け、セルごとにまとめて返す", async () => {
    const seller = await createSeller();
    const other = await createSeller();
    const unlinked = await seller.connect({ accessToken: null, refreshToken: null });
    servePoints({
      criteria: {
        y: item("y", [criterion("y")], { status: "INACTIVE" }),
        z: item("z", [criterion("z")], { status: "INACTIVE" }),
      },
    });

    const response = await seller.preview(
      toCsv(
        cells(seller.connection.id, { evaluationCriteria: "y:1;z:1;missing:1", buyNowPrice: "" }),
        // 行番号を詰めずに読み飛ばす、空の行。
        {},
        cells(seller.connection.id, { buyNowPrice: "0.5" }),
        cells(other.connection.id),
        cells(unlinked.id),
      ),
    );

    expect(await readInputErrors(response)).toEqual([
      { row: 2, field: "evaluationCriteria", code: "POINTS_ITEM_INACTIVE" },
      { row: 2, field: "evaluationCriteria", code: "POINTS_ITEM_NOT_FOUND" },
      { row: 4, field: "buyNowPrice", code: "PRICE_NOT_MULTIPLE_OF_TICK", packageTick: "1" },
      { row: 5, field: "pointsConnectionId", code: "POINTS_LINK_REQUIRED" },
      { row: 6, field: "pointsConnectionId", code: "POINTS_LINK_REQUIRED" },
    ]);
  });

  it("書式の誤りは、Pointsから取得せずに返す", async () => {
    const seller = await createSeller();
    const requested = servePoints();
    expect(
      await readInputErrors(
        await seller.preview(toCsv(cells(seller.connection.id, { quantity: "1.0" }))),
      ),
    ).toEqual([{ row: 2, field: "quantity", code: "INVALID_FORMAT" }]);
    expect(requested).toEqual([]);
  });

  it("名義とパッケージ・評価軸の組が20を超えたら、ファイル全体の誤りとする", async () => {
    const seller = await createSeller();
    const ids = Array.from({ length: 21 }, (_, index) => `c${index}`);
    const requested = servePoints({
      criteria: Object.fromEntries(ids.map((id) => [id, item(id, [criterion(id)])])),
    });
    const tooMany = [{ field: "file", code: "TOO_MANY_POINTS_ITEMS" }];
    const rows = ids.map((id) => cells(seller.connection.id, { evaluationCriteria: id }));
    const inOneCell = cells(seller.connection.id, {
      evaluationCriteria: ids.map((id) => `${id}:1`).join(";"),
    });

    expect(await readInputErrors(await seller.preview(toCsv(...rows)))).toEqual(tooMany);
    expect(await readInputErrors(await seller.preview(toCsv(inOneCell)))).toEqual(tooMany);
    expect(requested).toEqual([]);
    expect((await seller.preview(toCsv(...rows.slice(1)))).status).toBe(200);
  });

  it("5MiBを超えるファイルを413、ファイルのない要求を422、未ログインを401で拒否する", async () => {
    const { headers } = await createSeller();
    const send = (sentHeaders: Headers | undefined, file?: Uint8Array<ArrayBuffer>) =>
      exports.default.fetch(request("QUERY", "/preview", sentHeaders, { file }));

    expect(await readProblem(await send(headers, new Uint8Array(5_242_881)))).toMatchObject({
      status: 413,
      code: "REQUEST_BODY_TOO_LARGE",
    });
    expect(await readInputErrors(await send(headers))).toEqual([
      { field: "file", code: "REQUIRED" },
    ]);
    expect((await send(undefined, new Uint8Array(1))).status).toBe(401);
  });
});

// --------------------------------------------------

describe("importAuctions", () => {
  it("確認した内容のまま、行の順にオークションを作る", async () => {
    const seller = await createSeller();
    servePoints();
    const row = cells(seller.connection.id, {
      title: "商品1",
      externalUrls: "https://example.com/1 https://example.com/2",
      buyNowPrice: "7",
    });
    const csv = toCsv(row, cells(seller.connection.id, { title: "商品2" }));
    const { validationHash } = await readPreview(await seller.preview(csv));

    const data = await readData<AuctionVersion[]>(await seller.import(csv, validationHash), 201);

    expect(data).toEqual([
      { auctionId: expect.any(String), version: 1 },
      { auctionId: expect.any(String), version: 1 },
    ]);
    const saved = new Map((await listAuctionsOf(seller.userId)).map((row) => [row.id, row]));
    expect(saved.size).toBe(2);
    expect(saved.get(data[0]!.auctionId)).toMatchObject({
      title: "商品1",
      externalUrls: ["https://example.com/1", "https://example.com/2"],
      status: "SCHEDULED",
      startsAt: new Date(row.startsAt),
      buyNowPriceTickCount: expect.objectContaining({}),
      pointPackageComponents: [
        {
          evaluationCriterionId: "x",
          weight: 1,
          minimumUnit: "1",
          buyNowEnabled: true,
          publicName: "軸x",
        },
      ],
    });
    expect(saved.get(data[1]!.auctionId)).toMatchObject({ title: "商品2" });
  });

  it("1,000行を、1回の要求で作る", async () => {
    const seller = await createSeller();
    servePoints();
    const csv = toCsv(
      ...Array.from({ length: 1000 }, (_, index) =>
        cells(seller.connection.id, { title: `商品${index}`, description: "説明".repeat(500) }),
      ),
    );
    const { validationHash, rows } = await readPreview(await seller.preview(csv));
    expect(rows).toHaveLength(1000);

    const data = await readData<AuctionVersion[]>(await seller.import(csv, validationHash), 201);

    const saved = new Map((await listAuctionsOf(seller.userId)).map((row) => [row.id, row.title]));
    expect(data.map(({ auctionId }) => saved.get(auctionId))).toEqual(
      rows.map(({ title }) => title),
    );
  });

  it("確認した内容が同じなら、CSVの書き方が違っても確定する", async () => {
    const seller = await createSeller();
    servePoints();
    const row = cells(seller.connection.id, { buyNowPrice: "7" });
    const { validationHash } = await readPreview(await seller.preview(toCsv(row)));

    const rewritten = Object.fromEntries(
      Object.entries({ ...row, evaluationCriteria: "x:5", buyNowPrice: "7.00" }).toReversed(),
    );
    const response = await seller.import(`\uFEFF${toCsv(rewritten)}\n\n`, validationHash);

    expect(response.status).toBe(201);
  });

  it("確認した対象・条件・金額が変わっていたら、1件も作らずに再確認を求める", async () => {
    const seller = await createSeller();
    const secondConnection = await seller.connect();
    const original = { x: item("x", [criterion("x")]), y: item("y", [criterion("y")]) };
    servePoints({ criteria: original });
    const row = cells(seller.connection.id, {
      description: "",
      buyNowPrice: "4",
      extensionThresholdSeconds: "60",
      extensionDurationSeconds: "60",
      maxExtensions: "1",
    });
    const { validationHash } = await readPreview(await seller.preview(toCsv(row)));
    const expectChanged = async (csv: string) =>
      expect(await readProblem(await seller.import(csv, validationHash))).toMatchObject({
        status: 409,
        code: "CONFIRMATION_CHANGED",
      });

    for (const change of [
      { title: "別の商品" },
      { description: "説明" },
      { pointsConnectionId: secondConnection.id },
      { evaluationCriteria: "y" },
      { quantity: "2" },
      { startsAt: new Date(Date.now() + HOUR_MS / 2).toISOString() },
      { endsAt: new Date(Date.now() + 3 * HOUR_MS).toISOString() },
      { buyNowPrice: "5" },
      { extensionThresholdSeconds: "61" },
      { extensionDurationSeconds: "61" },
      { maxExtensions: "2" },
    ]) {
      await expectChanged(toCsv({ ...row, ...change }));
    }
    await expectChanged(toCsv(row, row));

    // CSVは同じまま、Pointsの最小単位か公開の名前が変わった場合。
    for (const change of [{ minimumUnit: "2" }, { name: "新しい名前" }, { isPublic: false }]) {
      servePoints({ criteria: { ...original, x: item("x", [criterion("x", change)]) } });
      await expectChanged(toCsv(row));
    }
    expect(await listAuctionsOf(seller.userId)).toEqual([]);
  });

  it("確認の後に、パッケージの割合か名前だけが変わっても、再確認を求める", async () => {
    const seller = await createSeller();
    const components = [criterion("x"), criterion("y")];
    servePoints({ packages: { p: item("p", components) } });
    const csv = toCsv(cells(seller.connection.id, { evaluationCriteria: "", pointPackages: "p" }));
    const { validationHash } = await readPreview(await seller.preview(csv));

    for (const changed of [
      item("p", [criterion("x", { weight: 2 }), criterion("y")]),
      item("p", components, { name: "新しい名前" }),
    ]) {
      servePoints({ packages: { p: changed } });
      expect(await readProblem(await seller.import(csv, validationHash))).toMatchObject({
        status: 409,
        code: "CONFIRMATION_CHANGED",
      });
    }
  });

  it("確認の後に停止した評価軸を含めば、1件も作らずに行の誤りを返す", async () => {
    const seller = await createSeller();
    servePoints({ criteria: { y: item("y", [criterion("y")]) } });
    const csv = toCsv(
      cells(seller.connection.id),
      cells(seller.connection.id, { evaluationCriteria: "y" }),
    );
    const { validationHash } = await readPreview(await seller.preview(csv));

    servePoints({ criteria: { y: item("y", [criterion("y", { status: "INACTIVE" })]) } });

    expect(await readInputErrors(await seller.import(csv, validationHash))).toEqual([
      { row: 3, field: "evaluationCriteria", code: "POINTS_ITEM_INACTIVE" },
    ]);
    expect(await listAuctionsOf(seller.userId)).toEqual([]);
  });

  it("確定済みの再送には、終了時刻を過ぎPointsが変わった後でも、初回の結果を返す", async () => {
    const seller = await createSeller();
    servePoints();
    const csv = toCsv(cells(seller.connection.id));
    const { validationHash } = await readPreview(await seller.preview(csv));
    const first = await readData(await seller.import(csv, validationHash, "key"), 201);

    servePoints({ criteria: { x: item("x", [criterion("x")], { status: "INACTIVE" }) } });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 3 * HOUR_MS });
    try {
      expect(await readData(await seller.import(csv, validationHash, "key"), 201)).toEqual(first);
      // 書き方だけが違うCSVも、同じ内容として扱う。
      const rewritten = `\uFEFF${csv.replaceAll("\n", "\r\n")}\r\n`;
      expect(await readData(await seller.import(rewritten, validationHash, "key"), 201)).toEqual(
        first,
      );
      expect(
        await readProblem(await seller.import(csv.replace("商品", "別"), validationHash, "key")),
      ).toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_REUSED" });
    } finally {
      vi.useRealTimers();
    }
    expect(await listAuctionsOf(seller.userId)).toHaveLength(1);
  });

  it("validationHashかIdempotency-Keyのない要求を拒否する", async () => {
    const { connection, headers } = await createSeller();
    const file = toCsv(cells(connection.id));
    expect(
      await readInputErrors(
        await exports.default.fetch(request("POST", "", headers, { file }, "key")),
      ),
    ).toEqual([{ field: "validationHash", code: "REQUIRED" }]);
    expect(
      await readProblem(
        await exports.default.fetch(request("POST", "", headers, { file, validationHash: "h" })),
      ),
    ).toMatchObject({ status: 400, code: "IDEMPOTENCY_KEY_REQUIRED" });
  });
});
