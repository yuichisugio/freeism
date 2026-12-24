import { env } from "cloudflare:workers";
import * as v from "valibot";
import { describe, expect, it, vi } from "vite-plus/test";

import { UseCaseError } from "../../usecases/use-case-error.ts";
import type { Dependencies } from "../app-env.ts";
import { createBaseApp } from "../base-app.ts";
import { pageResponse, successResponse } from "../responses.ts";
import { requireIdempotencyKey } from "./idempotency-key-middleware.ts";
import { jsonBody, multipartBody } from "./request-body-middleware.ts";
import { requestValidator } from "./request-validator.ts";

const REQUEST_ID = /^req_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const log = vi.fn<Dependencies["logger"]["log"]>();

const app = createBaseApp(
  () => ({ log }),
  () => ({}) as Dependencies,
);
const nameSchema = v.object({ name: v.pipe(v.string(), v.minLength(1)) });

app.query("/items", jsonBody(), requestValidator("json", nameSchema), (c) =>
  successResponse(c, c.req.valid("json")),
);
app.query(
  "/files",
  multipartBody(),
  requestValidator("form", v.object({ file: v.pipe(v.file(), v.maxSize(5_242_880)) })),
  async (c) => successResponse(c, { text: await c.req.valid("form").file.text() }),
);
app.post("/orders", jsonBody(), requestValidator("json", nameSchema), requireIdempotencyKey, (c) =>
  successResponse(c, { key: c.var.idempotencyKey }, 201),
);
app.query("/pages/:page", (c) =>
  pageResponse(c, {
    items: ["a"],
    page: Number(c.req.param("page")),
    pageSize: 20,
    hasNext: c.req.param("page") === "1",
  }),
);
app.delete("/items", (c) => c.body(null, 204));
app.get("/failures/:kind", (c) => {
  switch (c.req.param("kind")) {
    case "unexpected":
      throw new Error("SELECT * FROM secret_table");
    case "blocked":
      throw new UseCaseError("ACCOUNT_CLOSE_BLOCKED", { auctionIds: ["auction-1"] });
    case "dependency":
      throw new UseCaseError("DEPENDENCY_UNAVAILABLE", { retryAfter: "30" });
    default:
      throw new UseCaseError("VALIDATION_FAILED", {
        errors: [
          {
            code: "PRICE_NOT_MULTIPLE_OF_TICK",
            field: "auctions.0.buyNowPrice",
            packageTick: "0.5",
          },
        ],
      });
  }
});
app.get("/socket", () => {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.send("connected");
  return new Response(null, { status: 101, webSocket: client });
});

function send(path: string, init: RequestInit = {}) {
  return app.request(path, init, env);
}

function sendJson(
  path: string,
  body: string,
  headers: Record<string, string> = {},
  method = "QUERY",
) {
  return send(path, { method, body, headers: { "Content-Type": "application/json", ...headers } });
}

function sendFile(content: string | Uint8Array<ArrayBuffer>) {
  const body = new FormData();
  body.set("file", new File([content], "auctions.csv"));
  return send("/files", { method: "QUERY", body });
}

/** Problem Detailsの状態コードと`code`をまとめて取り出す。 */
async function readProblem(response: Response) {
  expect(response.headers.get("Content-Type")).toBe("application/problem+json");
  const problem = await response.json<Record<string, unknown>>();
  expect(problem.status).toBe(response.status);
  return problem;
}

describe("成功の応答", () => {
  it("dataとmetaを整形したJSONで返し、同じ通信IDを応答ヘッダーにも入れる", async () => {
    const response = await sendJson("/items", '{"name":"商品"}', { "X-Request-Id": "from-client" });
    const text = await response.text();
    const requestId = response.headers.get("X-Request-Id")!;
    expect(response.status).toBe(200);
    expect(requestId).toMatch(REQUEST_ID);
    expect(text).toBe(JSON.stringify({ data: { name: "商品" }, meta: { requestId } }, null, 2));
    expect(response.headers.get("Accept-Query")).toBe("application/json");
  });

  it.each([
    [1, { page: 1, hasPrevious: false, hasNext: true }],
    [2, { page: 2, hasPrevious: true, hasNext: false }],
  ])("%iページ目の一覧に、前後のページの有無を入れる", async (page, expected) => {
    const response = await send(`/pages/${page}`, { method: "QUERY" });
    expect(await response.json()).toEqual({
      data: ["a"],
      meta: { requestId: expect.stringMatching(REQUEST_ID), pageSize: 20, ...expected },
    });
  });

  it("204は本文なしで返し、通信IDを応答ヘッダーに入れる", async () => {
    const response = await send("/items", { method: "DELETE" });
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(response.headers.get("X-Request-Id")).toMatch(REQUEST_ID);
  });

  it("WebSocketの接続を保ったまま、共通のヘッダーを付ける", async () => {
    const response = await send("/socket");
    expect(response.status).toBe(101);
    expect(response.headers.get("X-Request-Id")).toMatch(REQUEST_ID);
    const message = new Promise((resolve) =>
      response.webSocket!.addEventListener("message", ({ data }) => resolve(data)),
    );
    response.webSocket!.accept();
    expect(await message).toBe("connected");
  });
});

describe("JSON本文", () => {
  it.each([
    ["Content-Typeがない", {}, 400, "MALFORMED_REQUEST"],
    ["JSONではない形式", { "Content-Type": "text/plain" }, 415, "CONTENT_TYPE_UNSUPPORTED"],
    [
      "JSONを拡張した形式",
      { "Content-Type": "application/ld+json" },
      415,
      "CONTENT_TYPE_UNSUPPORTED",
    ],
    [
      "UTF-8ではない文字コード",
      { "Content-Type": "application/json; charset=shift_jis" },
      415,
      "CONTENT_TYPE_UNSUPPORTED",
    ],
    ["解析できないContent-Type", { "Content-Type": "json" }, 415, "CONTENT_TYPE_UNSUPPORTED"],
  ])("%s要求を拒否する", async (_case, headers, status, code) => {
    // 文字列の本文では、`Content-Type`が自動で付く。
    const body = new TextEncoder().encode('{"name":"a"}');
    const response = await send("/items", { method: "QUERY", body, headers });
    expect(await readProblem(response)).toMatchObject({ status, code });
  });

  it("charsetを付けた、大文字の混ざるContent-Typeを受け付ける", async () => {
    const headers = { "Content-Type": 'Application/JSON; charset="UTF-8"' };
    expect((await sendJson("/items", '{"name":"a"}', headers)).status).toBe(200);
  });

  it.each(["", "{", "{'name':'a'}"])("構文の誤った本文 %j を400で拒否する", async (body) => {
    expect(await readProblem(await sendJson("/items", body))).toMatchObject({
      status: 400,
      code: "MALFORMED_REQUEST",
    });
  });

  it("256KiBまでの本文を受け付け、超えた本文を413で拒否する", async () => {
    const bodyOf = (bytes: number) => `{"name":"${"a".repeat(bytes - '{"name":""}'.length)}"}`;
    expect((await sendJson("/items", bodyOf(262_144))).status).toBe(200);
    expect(await readProblem(await sendJson("/items", bodyOf(262_145)))).toMatchObject({
      status: 413,
      code: "REQUEST_BODY_TOO_LARGE",
    });
  });

  it("入力値の誤りを、項目ごとのエラーを並べた422で返す", async () => {
    const response = await sendJson("/items", '{"name":""}');
    const requestId = response.headers.get("X-Request-Id");
    expect(await readProblem(response)).toEqual({
      type: "https://markets.freeism.app/problems/validation-failed",
      title: "Validation failed",
      status: 422,
      code: "VALIDATION_FAILED",
      requestId,
      errors: [{ field: "name", code: "INVALID_LENGTH", message: expect.any(String) }],
    });
  });
});

describe("multipart本文", () => {
  it("ファイルを受け取り、対応する形式をAccept-Queryで示す", async () => {
    const response = await sendFile("title\n商品");
    expect(await response.json()).toMatchObject({ data: { text: "title\n商品" } });
    expect(response.headers.get("Accept-Query")).toBe("multipart/form-data");
  });

  it.each([
    ["Content-Typeがない", {}, 400, "MALFORMED_REQUEST"],
    ["JSON", { "Content-Type": "application/json" }, 415, "CONTENT_TYPE_UNSUPPORTED"],
    ["boundaryがない", { "Content-Type": "multipart/form-data" }, 415, "CONTENT_TYPE_UNSUPPORTED"],
    [
      "構文の誤った",
      { "Content-Type": "multipart/form-data; boundary=x" },
      400,
      "MALFORMED_REQUEST",
    ],
  ])("%s要求を拒否する", async (_case, headers, status, code) => {
    const body = new TextEncoder().encode("{}");
    const response = await send("/files", { method: "QUERY", body, headers });
    expect(await readProblem(response)).toMatchObject({ status, code });
  });

  it("5MiBまでのファイルを受け付け、超えたファイルを413で拒否する", async () => {
    const maxFileBytes = 5_242_880;
    expect((await sendFile(new Uint8Array(maxFileBytes))).status).toBe(200);
    expect(await readProblem(await sendFile(new Uint8Array(maxFileBytes + 1)))).toMatchObject({
      status: 413,
      code: "REQUEST_BODY_TOO_LARGE",
    });
  });

  it("ファイルが小さくても、本文全体が上限を超えた要求を413で拒否する", async () => {
    const body = new FormData();
    body.set("file", new File(["title"], "auctions.csv"));
    body.set("note", "a".repeat(5_308_416));
    const response = await send("/files", { method: "QUERY", body });
    expect(await readProblem(response)).toMatchObject({
      status: 413,
      code: "REQUEST_BODY_TOO_LARGE",
    });
  });
});

describe("Idempotency-Key", () => {
  it("ヘッダーのない要求を400で拒否する", async () => {
    const response = await sendJson("/orders", '{"name":"a"}', {}, "POST");
    expect(await readProblem(response)).toMatchObject({
      status: 400,
      code: "IDEMPOTENCY_KEY_REQUIRED",
    });
  });

  it("ヘッダーの値を操作へ渡す", async () => {
    const headers = { "Idempotency-Key": "key-1" };
    const response = await sendJson("/orders", '{"name":"a"}', headers, "POST");
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ data: { key: "key-1" } });
  });
});

describe("失敗の応答", () => {
  it("想定外の例外は、内部の情報を含めない500を、整形したJSONで返す", async () => {
    const response = await send("/failures/unexpected");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const requestId = response.headers.get("X-Request-Id");
    expect(await response.clone().text()).toMatch(/^\{\n  "type"/);
    expect(await readProblem(response)).toEqual({
      type: "https://markets.freeism.app/problems/internal-error",
      title: "Internal error",
      status: 500,
      code: "INTERNAL_ERROR",
      requestId,
    });
  });

  it("業務の失敗に、操作で定めた補足情報を加える", async () => {
    expect(await readProblem(await send("/failures/blocked"))).toMatchObject({
      status: 409,
      code: "ACCOUNT_CLOSE_BLOCKED",
      auctionIds: ["auction-1"],
    });
    expect(await readProblem(await send("/failures/invalid"))).toMatchObject({
      status: 422,
      errors: [
        {
          code: "PRICE_NOT_MULTIPLE_OF_TICK",
          field: "auctions.0.buyNowPrice",
          packageTick: "0.5",
          message: expect.any(String),
        },
      ],
    });
  });

  it("外部サービスが示した待ち時間を、Retry-Afterで引き継ぐ", async () => {
    const response = await send("/failures/dependency");
    expect(response.headers.get("Retry-After")).toBe("30");
    expect(await readProblem(response)).toMatchObject({
      status: 503,
      code: "DEPENDENCY_UNAVAILABLE",
    });
  });
});

describe("運用のログ", () => {
  it.each([
    ["/items", "DELETE", { level: "info", outcome: "SUCCEEDED" }],
    [
      "/failures/blocked",
      "GET",
      { level: "info", outcome: "REJECTED", code: "ACCOUNT_CLOSE_BLOCKED" },
    ],
    [
      "/failures/unexpected",
      "GET",
      { level: "error", outcome: "FAILED", code: "INTERNAL_ERROR", error: expect.any(Error) },
    ],
  ])("%sの結果を、応答と同じ通信IDで1件出力する", async (path, method, expected) => {
    log.mockClear();
    const response = await send(path, { method });
    expect(log.mock.calls).toEqual([
      [
        expect.objectContaining({
          event: "HTTP_REQUEST",
          requestId: response.headers.get("X-Request-Id"),
          durationMs: expect.any(Number),
          ...expected,
        }),
      ],
    ]);
  });
});
