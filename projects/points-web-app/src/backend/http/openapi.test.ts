import { beforeAll, describe, expect, it } from "vite-plus/test";

import { POINTS_ERROR_CODES } from "../../shared/contracts/problem-details";
import { OAUTH_SCOPES } from "../../shared/utils/oauth-scopes";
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
 * Accountsとのやり取りに依存する操作のoperationId。
 * Accountsの通信の失敗・時間切れ・不正な応答を、503・504・502で返す。
 * @see ../usecases/accounts-connections/accounts-dependency-failure.ts
 */
const ACCOUNTS_DEPENDENT_OPERATION_IDS = [
  "commitDirectEvaluationsCsv",
  "confirmMyClaim",
  "createAccountsConnection",
  "createDirectEvaluation",
  "previewDirectEvaluation",
  "previewDirectEvaluationsCsv",
  "previewMyClaim",
  "updateAccountsConnection",
];

/**
 * 本人認証を使わず、認証の失敗の401を返さない分類。
 */
const UNAUTHENTICATED_AUTHORIZATIONS: RouteAuthorization[] = ["PUBLIC", "BODY_TOKENS"];

/**
 * 成功の状態コードが200だけでない操作の、成功の状態コード。
 * ハンドラが返す状態コードと合わせる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#http状態コード
 */
const SUCCESS_STATUSES: Record<string, string[]> = {
  createEvaluationCriterion: ["201"],
  deleteEvaluationCriterion: ["204"],
  addEvaluationCriterionAdmin: ["200", "201"],
  removeEvaluationCriterionAdmin: ["204"],
  updateMonthlyEvaluationSettings: ["200", "201"],
  createPointPackage: ["201"],
  deletePointPackage: ["204"],
  addPointPackageAdmin: ["200", "201"],
  removePointPackageAdmin: ["204"],
  createExchange: ["201"],
  createTransfer: ["201"],
  createAccountsConnection: ["201"],
  createDirectEvaluation: ["201"],
  confirmMyClaim: ["201"],
  deleteMyNotification: ["204"],
  createOAuthClient: ["201"],
  deleteOAuthClient: ["204"],
  addOAuthClientAdmin: ["200", "201"],
  removeOAuthClientAdmin: ["204"],
  sendAnnouncement: ["201"],
};

/**
 * 文書の中で、要素の定義のない配列（`items: {}`）の位置を返す。
 */
function untypedArrayPathsOf(value: unknown, path = ""): string[] {
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => {
    const childPath = `${path}/${key}`;
    const isEmptyItems =
      key === "items" &&
      typeof child === "object" &&
      child !== null &&
      !Array.isArray(child) &&
      Object.keys(child).length === 0;
    return isEmptyItems ? [childPath] : untypedArrayPathsOf(child, childPath);
  });
}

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

  it("全操作の成功の状態コードは、仕様の状態コードの表と一致する", () => {
    const successStatusesOf = (operation: Operation) =>
      Object.keys(operation.responses).filter((status) => status.startsWith("2"));

    expect(
      [...operations.values()].map((operation) => [
        operation.operationId,
        successStatusesOf(operation),
      ]),
    ).toEqual(
      [...operations.values()].map((operation) => [
        operation.operationId,
        SUCCESS_STATUSES[operation.operationId!] ?? ["200"],
      ]),
    );
  });

  it("全操作の成功の応答は、本文のない204を除いて本文の定義を持つ", () => {
    const successResponses = [...operations.values()].flatMap((operation) =>
      Object.entries(operation.responses)
        .filter(([status]) => status.startsWith("2"))
        .map(([status, response]) => [operation.operationId, status, response] as const),
    );

    expect(
      successResponses.map(([operationId, status, { content }]) => [
        operationId,
        status,
        Object.values(content ?? {}).map(({ schema }) => schema !== undefined),
      ]),
    ).toEqual(
      successResponses.map(([operationId, status]) => [
        operationId,
        status,
        status === "204" ? [] : [true],
      ]),
    );
  });

  it("全操作は、失敗の応答をProblem Detailsの本文で出す", () => {
    const failureMediaTypesOf = (operation: Operation) =>
      Object.entries(operation.responses)
        .filter(([status]) => /^[45]/.test(status))
        .map(([, response]) => Object.keys(response.content ?? {}));

    expect(
      [...operations.values()].map((operation) => [
        operation.operationId,
        failureMediaTypesOf(operation).length > 0 &&
          failureMediaTypesOf(operation).every(
            (mediaTypes) => mediaTypes.join() === "application/problem+json",
          ),
      ]),
    ).toEqual([...operations.values()].map((operation) => [operation.operationId, true]));
  });

  it("Accountsに依存する操作だけが、Accountsの失敗の502・503・504を出す", () => {
    const dependencyStatusesOf = (operation: Operation) =>
      Object.keys(operation.responses).filter((status) => ["502", "503", "504"].includes(status));
    const dependentOperations = [...operations.values()]
      .filter((operation) => dependencyStatusesOf(operation).length > 0)
      .toSorted((left, right) => left.operationId!.localeCompare(right.operationId!));

    expect(
      dependentOperations.map((operation) => [
        operation.operationId,
        dependencyStatusesOf(operation),
      ]),
    ).toEqual(
      ACCOUNTS_DEPENDENT_OPERATION_IDS.map((operationId) => [operationId, ["502", "503", "504"]]),
    );
  });

  it.each(ROUTE_AUTHORIZATIONS)(
    "%s %s は、%s の分類の認証の失敗と、レート制限の失敗を出す",
    (method, path, authorization) => {
      const statuses = Object.keys(operations.get(`${method} ${openApiPathOf(path)}`)!.responses);

      expect({
        401: statuses.includes("401"),
        429: statuses.includes("429"),
      }).toEqual({ 401: !UNAUTHENTICATED_AUTHORIZATIONS.includes(authorization), 429: true });
    },
  );

  it("公開の取得は、退会済みの本人の要求を拒否する403を出す", () => {
    const optionalReadOperations = ROUTE_AUTHORIZATIONS.filter(
      ([, , authorization]) => authorization === "OPTIONAL_READ",
    ).map(([method, path]) => operations.get(`${method} ${openApiPathOf(path)}`)!);

    expect(optionalReadOperations).toHaveLength(6);
    expect(
      optionalReadOperations.map((operation) => [
        operation.operationId,
        Object.keys(operation.responses).includes("403"),
      ]),
    ).toEqual(optionalReadOperations.map((operation) => [operation.operationId, true]));
  });

  it("本文を受ける操作は、本文の容量・形式・検証の失敗の413・415・422を出す", () => {
    const operationsWithBody = [...operations.values()].filter(
      (operation) => operation.requestBody !== undefined,
    );

    expect(
      operationsWithBody.map((operation) => [
        operation.operationId,
        ["413", "415", "422"].filter((status) => status in operation.responses),
      ]),
    ).toEqual(
      operationsWithBody.map((operation) => [operation.operationId, ["413", "415", "422"]]),
    );
  });

  it("Problem Detailsは、途中まで確定した位置や失敗した要素を示す拡張項目を任意の項目として出す", () => {
    const problemDetails = document.components?.schemas?.ProblemDetails as {
      properties: Record<string, unknown>;
      required: string[];
    };
    const extensionNames = [
      "itemIndexes",
      "evaluationMonths",
      "lastCompletedMonth",
      "lastCompletedRow",
      "lastCompletedEntry",
    ];

    expect(Object.keys(problemDetails.properties)).toEqual(expect.arrayContaining(extensionNames));
    expect(problemDetails.required).not.toEqual(expect.arrayContaining(extensionNames));
  });

  it("直接評価の宛先は、4種類の宛先の入力の定義を出す", () => {
    const preview = operations.get("QUERY /api/v1/direct-evaluations/preview")!;
    const body = preview.requestBody?.content["application/json"]?.schema as {
      properties: { entries: { items: { properties: { recipient: { oneOf?: unknown[] } } } } };
    };

    expect(body.properties.entries.items.properties.recipient.oneOf).toHaveLength(4);
  });

  it("OAuthのscopeは、外部アプリが求められるscopeを全て説明する", () => {
    const oauth = document.components?.securitySchemes?.oauth as {
      flows: { authorizationCode: { scopes: Record<string, string> } };
    };

    expect(Object.keys(oauth.flows.authorizationCode.scopes).toSorted()).toEqual(
      [...OAUTH_SCOPES].toSorted(),
    );
  });

  it("配列は、要求・応答とも要素の定義を出す", () => {
    expect(untypedArrayPathsOf(document)).toEqual([]);
  });

  it("金額・最小単位・倍率・係数は、共通の十進数の定義で、仕様の書式と例を出す", () => {
    const decimal = document.components?.schemas?.Decimal as {
      type: string;
      pattern: string;
      examples: string[];
    };
    const pattern = new RegExp(decimal.pattern);
    const pointHistory = document.components?.schemas?.PointHistoryBody as {
      properties: { data: { items: { properties: { changes: { items: unknown } } } } };
    };
    const transfer = operations.get("POST /api/v1/me/transfers")!;

    expect(decimal).toMatchObject({ type: "string", examples: expect.any(Array) });
    expect(decimal.examples.every((example) => pattern.test(example))).toBe(true);
    expect(
      ["0", "1", "0.5", "1234.5", "-1.25", "123456789012345678901234567890.1234"].map((text) =>
        pattern.test(text),
      ),
    ).toEqual([true, true, true, true, true, true]);
    expect(
      ["01", ".5", "1.", "+1", "1,000", "1e3", "1.00000", "1000000000000000000000000000000"].map(
        (text) => pattern.test(text),
      ),
    ).toEqual([false, false, false, false, false, false, false, false]);
    expect(pointHistory.properties.data.items.properties.changes.items).toMatchObject({
      properties: { deltaAmount: { $ref: "#/components/schemas/Decimal" } },
    });
    expect(transfer.requestBody?.content["application/json"]?.schema).toMatchObject({
      properties: {
        amount: { type: "string", pattern: decimal.pattern, examples: expect.any(Array) },
      },
    });
  });

  it("バッジは、Shields.ioのエンドポイントの形の本文を出す", () => {
    const badge = operations.get(
      "GET /api/v1/users/{userId}/points/{evaluationCriterionId}/badge",
    )!;

    expect(schemaRefOf(badge, "200", "application/json")).toBe("PointBadge");
    expect(document.components?.schemas?.PointBadge).toMatchObject({
      properties: { schemaVersion: { const: 1 } },
      required: expect.arrayContaining(["schemaVersion", "label", "message"]),
    });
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
