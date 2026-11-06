import { beforeAll, describe, expect, it } from "vite-plus/test";

import { POINTS_ERROR_CODES } from "../../shared/contracts/problem-details";
import { createApp } from "../app";
import {
  ROUTE_AUTHORIZATIONS,
  type RouteAuthorization,
} from "../test/support/route-authorizations";
import { generateOpenApiDocument } from "./openapi";

/**
 * 生成した文書の型。
 */
type OpenApiDocument = Awaited<ReturnType<typeof generateOpenApiDocument>>;

/**
 * 文書の1つの操作。
 * 確かめる項目だけを型にする。
 */
interface Operation {
  operationId?: string;
  security?: unknown;
  requestBody?: { required?: boolean; content: Record<string, { schema: unknown }> };
  parameters?: { in: string; name: string; required?: boolean; schema: unknown }[];
  responses: Record<string, { content?: Record<string, { schema: unknown }> }>;
}

/**
 * 認証の分類ごとに、文書へ出すsecurity要件。
 * 本文で認証する一括精算は、本人認証を使わない経路と同じく空にし、説明で認証を示す。
 */
const EXPECTED_SECURITY: Record<RouteAuthorization, unknown> = {
  "points:read": [{ oauth: ["points:read"] }, { cookieSession: [] }],
  "points:edit": [{ oauth: ["points:edit"] }, { cookieSession: [] }],
  "points:admin": [{ oauth: ["points:admin"] }, { cookieSession: [] }],
  OPTIONAL_READ: [{}, { oauth: ["points:read"] }, { cookieSession: [] }],
  COOKIE_SESSION: [{ cookieSession: [] }],
  PUBLIC: [],
  BODY_TOKENS: [],
};

/**
 * `Idempotency-Key`を必須とする操作のoperationId。
 * @see ./middleware/idempotency-key-middleware.ts
 */
const IDEMPOTENT_OPERATION_IDS = [
  "commitEvaluationCriteriaCsv",
  "commitExchangeRatesCsv",
  "commitExchangesCsv",
  "commitDirectEvaluationsCsv",
  "commitMonthlyEvaluationSettingsCsv",
  "commitPointPackagesCsv",
  "commitSettingsRestore",
  "commitTransfersCsv",
  "confirmMyClaim",
  "createDirectEvaluation",
  "createEvaluationCriterion",
  "createExchange",
  "createPointPackage",
  "createTransfer",
  "debitPointSettlement",
  "sendAnnouncement",
  "updateMonthlyEvaluationSettings",
];

/**
 * Honoの経路のパスを、OpenAPIのパスにする。
 */
function openApiPathOf(path: string): string {
  return path.replaceAll(/:([A-Za-z]+)/g, "{$1}");
}

/**
 * 文書の操作の一覧を、`メソッド パス`をキーにして返す。
 */
function operationsOf(document: OpenApiDocument): Map<string, Operation> {
  return new Map(
    Object.entries(document.paths).flatMap(([path, item]) =>
      Object.entries(item as Record<string, Operation>).map(
        ([method, operation]) => [`${method.toUpperCase()} ${path}`, operation] as const,
      ),
    ),
  );
}

/**
 * 応答の本文の`$ref`が指す、`components.schemas`の名前を返す。
 */
function schemaRefOf(operation: Operation, status: string, mediaType: string): unknown {
  const schema = operation.responses[status]?.content?.[mediaType]?.schema as { $ref?: string };
  return schema?.$ref?.replace("#/components/schemas/", "");
}

/**
 * Points独自APIの経路から生成したOpenAPIの文書を確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpリクエストhttpレスポンス
 * @see ./openapi.ts
 */
describe("OpenAPIの文書", () => {
  let document: OpenApiDocument;
  let operations: Map<string, Operation>;

  beforeAll(async () => {
    document = await generateOpenApiDocument(createApp());
    operations = operationsOf(document);
  });

  it("OpenAPI 3.2の文書として、Points独自APIの全経路を分類表の操作だけで出す", () => {
    expect(document.openapi).toBe("3.2.0");
    expect([...operations.keys()].toSorted()).toEqual(
      ROUTE_AUTHORIZATIONS.map(([method, path]) => `${method} ${openApiPathOf(path)}`).toSorted(),
    );
  });

  it("QUERYの経路は、パスのquery操作として出す", () => {
    const pointBalances = document.paths["/api/v1/me/point-balances"] as Record<string, Operation>;

    expect(Object.keys(pointBalances)).toEqual(["query"]);
    expect(pointBalances.query?.requestBody?.content).toHaveProperty("application/json");
  });

  it("operationIdは、全経路で仕様の名前と一致し、重ならない", () => {
    const operationIds = ROUTE_AUTHORIZATIONS.map(([method, path, , operationId]) => [
      `${method} ${openApiPathOf(path)}`,
      operationId,
    ]);

    expect(operationIds.map(([key]) => [key, operations.get(key!)?.operationId])).toEqual(
      operationIds,
    );
    expect(new Set(operationIds.map(([, operationId]) => operationId)).size).toBe(
      operationIds.length,
    );
  });

  it.each(ROUTE_AUTHORIZATIONS)(
    "%s %s のsecurityは、%s の分類のsecurity要件にする",
    (method, path, authorization) => {
      const operation = operations.get(`${method} ${openApiPathOf(path)}`);

      expect(operation?.security).toEqual(EXPECTED_SECURITY[authorization]);
    },
  );

  it("残高一覧と一括精算は、成功の本文とProblem Detailsの失敗の本文を出す", () => {
    const pointBalances = operations.get("QUERY /api/v1/me/point-balances")!;
    const settlement = operations.get("POST /api/v1/settlement-debits")!;

    expect(pointBalances.responses["200"]?.content?.["application/json"]?.schema).toMatchObject({
      properties: {
        data: { type: "array", items: { required: expect.arrayContaining(["balance"]) } },
        meta: { required: ["requestId"] },
      },
    });
    expect(settlement.responses["200"]?.content?.["application/json"]?.schema).toMatchObject({
      properties: { data: { required: ["status", "debitedAt"] } },
    });
    expect(schemaRefOf(pointBalances, "401", "application/problem+json")).toBe("ProblemDetails");
    expect(schemaRefOf(settlement, "409", "application/problem+json")).toBe(
      "SettlementProblemDetails",
    );
    expect(document.components?.schemas?.ProblemDetails).toMatchObject({
      required: ["type", "title", "status", "code", "requestId"],
    });
  });

  it("利用者の詳細と検索は、共通の応答の定義を成功の本文として出し、エラーコードを列挙する", () => {
    const getUser = operations.get("QUERY /api/v1/users/{userId}")!;
    const updateUser = operations.get("PATCH /api/v1/users/{userId}")!;
    const search = operations.get("QUERY /api/v1/search")!;

    expect(schemaRefOf(getUser, "200", "application/json")).toBe("UserProfileBody");
    expect(schemaRefOf(updateUser, "200", "application/json")).toBe("UserProfileBody");
    expect(schemaRefOf(search, "200", "application/json")).toBe("SearchBody");
    expect(schemaRefOf(getUser, "404", "application/problem+json")).toBe("ProblemDetails");
    expect(document.components?.schemas?.UserProfileBody).toMatchObject({
      properties: {
        data: { required: expect.arrayContaining(["basicInfo", "points", "history"]) },
        meta: { required: ["requestId"] },
      },
    });
    expect(document.components?.schemas?.SearchBody).toMatchObject({
      properties: {
        data: { type: "array", items: { required: expect.arrayContaining(["type", "editable"]) } },
        meta: { required: ["requestId", "page", "pageSize", "hasPrevious", "hasNext"] },
      },
    });
    expect(document.components?.schemas?.ProblemDetails).toMatchObject({
      properties: { code: { enum: [...POINTS_ERROR_CODES] } },
    });
  });

  it("評価軸・パッケージの詳細、交換倍率の一覧、利用者の履歴は、共通の応答の定義を成功の本文として出す", () => {
    const expectedRefs = [
      ["QUERY /api/v1/evaluation-criteria/{evaluationCriterionId}", "EvaluationCriterionBody"],
      ["QUERY /api/v1/point-packages/{pointPackageId}", "PointPackageBody"],
      [
        "QUERY /api/v1/evaluation-criteria/{evaluationCriterionId}/exchange-rates",
        "ExchangeRatesBody",
      ],
      ["QUERY /api/v1/users/{userId}/history", "PointHistoryBody"],
    ];

    expect(
      expectedRefs.map(([key]) => [
        key,
        schemaRefOf(operations.get(key!)!, "200", "application/json"),
      ]),
    ).toEqual(expectedRefs);
    expect(
      schemaRefOf(
        operations.get("QUERY /api/v1/point-packages/{pointPackageId}")!,
        "409",
        "application/problem+json",
      ),
    ).toBe("ProblemDetails");
    expect(document.components?.schemas?.PointHistoryBody).toMatchObject({
      properties: {
        data: { type: "array", items: { required: expect.arrayContaining(["kind", "changes"]) } },
        meta: { required: ["requestId", "page", "pageSize", "hasPrevious", "hasNext"] },
      },
    });
    expect(document.components?.schemas?.EvaluationCriterionBody).toMatchObject({
      properties: {
        data: { required: expect.arrayContaining(["monthlyEvaluationSettings", "calculation"]) },
        meta: { required: ["requestId", "page", "pageSize", "hasPrevious", "hasNext"] },
      },
    });
  });

  it("交換・譲渡・自動分配の設定と、交換・譲渡のCSVは、共通の応答の定義を成功の本文として出す", () => {
    const expectedRefs = [
      ["QUERY /api/v1/me/exchanges/preview", "200", "ExchangePreviewBody"],
      ["POST /api/v1/me/exchanges", "201", "ExchangeResultBody"],
      ["QUERY /api/v1/me/transfers/preview", "200", "TransferPreviewBody"],
      ["POST /api/v1/me/transfers", "201", "TransferResultBody"],
      ["PUT /api/v1/me/auto-distribution-setting", "200", "AutoDistributionSettingBody"],
      ["QUERY /api/v1/csv-imports/exchanges/preview", "200", "ExchangeCsvPreviewBody"],
      ["POST /api/v1/csv-imports/exchanges", "200", "LedgerCsvCommitBody"],
      ["QUERY /api/v1/csv-imports/transfers/preview", "200", "TransferCsvPreviewBody"],
      ["POST /api/v1/csv-imports/transfers", "200", "LedgerCsvCommitBody"],
    ];

    expect(
      expectedRefs.map(([key, status]) => [
        key,
        status,
        schemaRefOf(operations.get(key!)!, status!, "application/json"),
      ]),
    ).toEqual(expectedRefs);
  });

  it("本文を検証する操作は、requestBodyを必須として出し、本文のない操作には出さない", () => {
    const operationsWithBody = [...operations.values()].filter(
      (operation) => operation.requestBody !== undefined,
    );

    expect(
      operationsWithBody.map((operation) => [
        operation.operationId,
        operation.requestBody?.required,
      ]),
    ).toEqual(operationsWithBody.map((operation) => [operation.operationId, true]));
    expect(operations.get("QUERY /api/v1/me/point-balances")?.requestBody?.required).toBe(true);
    expect(
      operations.get("DELETE /api/v1/evaluation-criteria/{evaluationCriterionId}")?.requestBody,
    ).toBeUndefined();
  });

  it("Idempotency-Keyを要求する操作だけが、必須のヘッダーとして出す", () => {
    const idempotentOperationIds = [...operations.values()]
      .filter((operation) =>
        operation.parameters?.some(
          (parameter) => parameter.in === "header" && parameter.name === "Idempotency-Key",
        ),
      )
      .map((operation) => operation.operationId);

    expect(new Set(idempotentOperationIds)).toEqual(new Set(IDEMPOTENT_OPERATION_IDS));
    expect(operations.get("POST /api/v1/settlement-debits")?.parameters).toContainEqual(
      expect.objectContaining({
        in: "header",
        name: "Idempotency-Key",
        required: true,
        schema: { type: "string", minLength: 1, maxLength: 255 },
      }),
    );
  });

  it("要求の定義は、型を変える前の入力の形で出す", () => {
    const deleteCriterion = operations.get(
      "DELETE /api/v1/evaluation-criteria/{evaluationCriterionId}",
    )!;
    const commitCsv = operations.get("POST /api/v1/csv-imports/transfers")!;

    expect(deleteCriterion.parameters).toContainEqual(
      expect.objectContaining({
        in: "query",
        name: "expectedVersion",
        schema: expect.objectContaining({ type: "string" }),
      }),
    );
    expect(Object.keys(commitCsv.requestBody?.content ?? {})).toEqual(["multipart/form-data"]);
    expect(commitCsv.requestBody?.content["multipart/form-data"]?.schema).toMatchObject({
      properties: { file: { type: "string", contentMediaType: "text/csv" } },
    });
  });
});
