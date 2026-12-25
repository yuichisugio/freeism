import { Hono } from "hono";
import { describeRoute } from "hono-openapi";
import * as v from "valibot";
import { beforeAll, describe, expect, it } from "vite-plus/test";

import { boundedArray, emptyRequestSchema } from "../../shared/contracts/requests.ts";
import { dataResponseSchema } from "../../shared/contracts/responses.ts";
import { decimalSchema } from "../../shared/contracts/values.ts";
import { amountSchema } from "../../shared/schemas/amount.ts";
import type { AppEnv } from "./app-env.ts";
import { requireAppAdmin, requireCookieSession } from "./auth/viewer-middleware.ts";
import { requireIdempotencyKey } from "./middleware/idempotency-key-middleware.ts";
import { jsonBody, multipartBody } from "./middleware/request-body-middleware.ts";
import { requestValidator } from "./middleware/request-validator.ts";
import { createOpenApiDocument, documentProblems, documentSuccess } from "./openapi.ts";

const app = new Hono<AppEnv>()
  .query(
    "/api/v1/items",
    describeRoute({
      operationId: "listItems",
      responses: {
        ...documentSuccess(200, "Items.", dataResponseSchema(v.object({ price: decimalSchema }))),
        ...documentProblems("VALIDATION_FAILED"),
      },
    }),
    jsonBody(),
    requestValidator(
      "json",
      v.object({
        q: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(100))),
        price: amountSchema,
        ids: boundedArray(v.string(), { minLength: 1, maxLength: 3 }),
      }),
    ),
    (c) => c.body(null),
  )
  .post(
    "/api/v1/items/import",
    describeRoute({
      operationId: "importItems",
      responses: documentProblems("CONFIRMATION_CHANGED"),
    }),
    requireCookieSession,
    requireAppAdmin,
    multipartBody(),
    requestValidator("form", v.object({ file: v.pipe(v.file(), v.maxSize(10)) })),
    requireIdempotencyKey,
    (c) => c.body(null),
  )
  .query(
    "/api/v1/settings",
    describeRoute({ operationId: "getSettings" }),
    jsonBody(),
    requestValidator("json", emptyRequestSchema),
    (c) => c.body(null),
  )
  .get("/api/v1/undocumented", (c) => c.body(null));

let document: Awaited<ReturnType<typeof createOpenApiDocument>>;
beforeAll(async () => {
  document = await createOpenApiDocument(app);
});

describe("createOpenApiDocument", () => {
  it("QUERYの経路を、OpenAPI 3.2のquery操作として出す", () => {
    expect(document.openapi).toBe("3.2.0");
    expect(document.paths["/api/v1/items"]).toHaveProperty("query.operationId", "listItems");
  });

  it("文書を付けていない経路を出さない", () => {
    expect(document.paths).not.toHaveProperty("/api/v1/undocumented");
  });

  it("要求の本文を、変換する前の入力の形で必須として出す", () => {
    expect(document.paths["/api/v1/items"]!.query!.requestBody).toEqual({
      required: true,
      content: {
        "application/json": {
          schema: {
            type: "object",
            required: ["price", "ids"],
            properties: {
              q: { type: "string", maxLength: 100 },
              price: {
                type: "string",
                pattern: expect.stringMatching(/^\^/),
                examples: ["1234.5", "0.0001"],
              },
              ids: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 3 },
            },
          },
        },
      },
    });
  });

  it("必須の項目がない操作でも、本文を必須として出す", () => {
    expect(document.paths["/api/v1/settings"]!.query!.requestBody).toHaveProperty("required", true);
  });

  it("multipartの本文は1つの形式だけとし、ファイルをCSVの文字列として出す", () => {
    expect(document.paths["/api/v1/items/import"]!.post!.requestBody).toEqual({
      required: true,
      content: {
        "multipart/form-data": {
          schema: {
            type: "object",
            required: ["file"],
            properties: { file: { type: "string", contentMediaType: "text/csv" } },
          },
        },
      },
    });
  });

  it("本人認証を検査する操作だけに、Cookieセッションを必須として出す", () => {
    expect(document.security).toEqual([{}, { cookieSession: [] }]);
    expect(document.paths["/api/v1/items"]!.query).not.toHaveProperty("security");
    expect(document.paths["/api/v1/items/import"]!.post!.security).toEqual([{ cookieSession: [] }]);
    expect(document.components.securitySchemes).toHaveProperty("cookieSession");
  });

  it("Idempotency-Keyを、検査する操作の必須のヘッダーとして出す", () => {
    expect(document.paths["/api/v1/items"]!.query).not.toHaveProperty("parameters");
    expect(document.paths["/api/v1/items/import"]!.post!.parameters).toMatchObject([
      { in: "header", name: "Idempotency-Key", required: true },
    ]);
  });

  it("ミドルウェアが返す失敗と、全操作に共通する429を応答に加える", () => {
    const query = document.paths["/api/v1/items"]!.query!;
    const post = document.paths["/api/v1/items/import"]!.post!;
    expect(Object.keys(query.responses!)).toEqual(["200", "400", "413", "415", "422", "429"]);
    expect(Object.keys(post.responses!)).toEqual(["400", "401", "403", "409", "413", "415", "429"]);
    expect(post.responses!["403"]).toEqual({
      description: "`ACCOUNT_CLOSED`\n\n`PERMISSION_DENIED`",
      content: {
        "application/problem+json": { schema: { $ref: "#/components/schemas/ProblemDetails" } },
      },
    });
    expect(post.responses!["409"]).toHaveProperty(
      "description",
      "`CONFIRMATION_CHANGED`\n\n`IDEMPOTENCY_KEY_REUSED`",
    );
  });

  it("応答の金額を、共通のDecimalの定義で出す", () => {
    expect(document.paths["/api/v1/items"]!.query!.responses!["200"]).toHaveProperty(
      ["content", "application/json", "schema", "properties", "data", "properties", "price"],
      { $ref: "#/components/schemas/Decimal" },
    );
    expect(document.components.schemas).toHaveProperty("Decimal.type", "string");
  });
});
