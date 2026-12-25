import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import BigNumber from "bignumber.js";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import type { PointsOAuthClient } from "../../infrastructure/auth/oauth-client-config.ts";
import { PointsApi } from "../../infrastructure/points/points-api.ts";
import { PointsSettlements } from "../../infrastructure/points/points-settlements.ts";
import { TEST_SECRETS } from "../support/test-secrets.ts";

/**
 * Marketsが送る要求と受け取る応答が、PointsのOpenAPIの文書と合うことを確かめる。
 * 文書はGitで管理しないため、`pnpm run test:contract`が、Pointsで文書を作ってから実行する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#pointsmarkets連携
 */

/** OpenAPIの文書で使われている、JSON Schemaの項目。 */
interface Schema {
  $ref?: string;
  type?: string;
  format?: string;
  pattern?: string;
  const?: unknown;
  enum?: unknown[];
  anyOf?: Schema[];
  oneOf?: Schema[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
}

interface Operation {
  parameters?: { in: string; name: string; required?: boolean }[];
  requestBody: { content: Record<string, { schema: Schema }> };
  responses: Record<string, { content: Record<string, { schema: Schema }> }>;
}

const DOCUMENT_PATH = fileURLToPath(
  new URL("../../../../../points-web-app/dist/openapi.json", import.meta.url),
);
const document = JSON.parse(readFileSync(DOCUMENT_PATH, "utf8")) as {
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, Schema> };
};

const RESOURCE = "https://points.example/api/v1";
const CONNECTION_ID = "connection";

const token = {
  pointsConnectionId: CONNECTION_ID,
  client: {
    providerId: "points-local",
    origin: "https://points.example",
    resource: RESOURCE,
    clientId: "client",
    ...JSON.parse(TEST_SECRETS.POINTS_PROVIDER_KEYS).local,
  } satisfies PointsOAuthClient,
  accessToken: "access",
  accessTokenExpiresAt: null,
  encryptedRefreshToken: "refresh",
  updatedAt: new Date(),
};
const available = async () => ({ outcome: "AVAILABLE" as const, token });
const api = new PointsApi({ get: available, renew: available, expire: async () => {} });
const settlements = new PointsSettlements({
  getAll: async (ids) => ({ outcome: "AVAILABLE", tokens: ids.map(() => token) }),
  reject: async () => {},
});

/** 失敗の応答を返すときの、状態コードとコード。`undefined`なら成功の応答を返す。 */
let failure: { status: number; code: string } | undefined;

beforeEach(() => {
  failure = undefined;
  vi.stubGlobal("fetch", async (url: string, init: ReceivedInit) => respondAsDocumented(url, init));
});

afterEach(() => vi.unstubAllGlobals());

it("残高の全項目を受け取れる", async () => {
  const result = await api.listBalances(CONNECTION_ID);

  expect(result).toMatchObject({ outcome: "SUCCEEDED", data: expect.any(Array) });
});

it("検索の条件が受け付けられ、結果とページ情報を受け取れる", async () => {
  const result = await api.searchItems(CONNECTION_ID, { q: "検索語", page: 2 });

  expect(result).toMatchObject({ outcome: "SUCCEEDED", data: { items: expect.any(Array) } });
});

it("パッケージと評価軸の、詳細と計算情報を受け取れる", async () => {
  const result = await api.getItems(CONNECTION_ID, [
    { type: "POINT_PACKAGE", id: "package" },
    { type: "EVALUATION_CRITERION", id: "criterion" },
  ]);

  const item = { outcome: "SUCCEEDED", data: { calculation: expect.any(Array) } };
  expect(result).toMatchObject({ outcome: "SUCCEEDED", data: [item, item] });
});

it.each([
  [401, "INVALID_ACCESS_TOKEN", { outcome: "LINK_REQUIRED" }],
  [403, "ACCOUNT_CLOSED", { outcome: "LINK_REQUIRED" }],
  [403, "INSUFFICIENT_SCOPE", { outcome: "LINK_REQUIRED" }],
  [404, "RESOURCE_NOT_FOUND", { outcome: "SUCCEEDED", data: [{ outcome: "ITEM_NOT_FOUND" }] }],
  [
    409,
    "POINT_PACKAGE_LIMIT_EXCEEDED",
    { outcome: "SUCCEEDED", data: [{ outcome: "PACKAGE_LIMIT_EXCEEDED" }] },
  ],
])("文書にある失敗の%i %sを区別できる", async (status, code, expected) => {
  failure = { status, code };

  expect(await api.getItems(CONNECTION_ID, [{ type: "POINT_PACKAGE", id: "package" }])).toEqual(
    expected,
  );
});

/** 2人分の一括精算を送る。 */
async function debit() {
  const component = { evaluationCriterionId: "criterion", requiredAmount: new BigNumber("1e29") };
  const winner = { pointsConnectionId: CONNECTION_ID, components: [component] };
  const preparation = await settlements.prepare({
    idempotencyKey: "key",
    winners: [winner, winner],
  });
  return preparation.outcome === "READY" ? preparation.debit.send() : preparation;
}

it("一括精算の要求が受け付けられ、引き落としの日時を受け取れる", async () => {
  expect(await debit()).toEqual({ outcome: "DEBITED", debitedAt: expect.any(Date) });
});

it.each(["AUTHORIZATION_UNAVAILABLE", "INSUFFICIENT_BALANCE"])(
  "一括精算の409 %sから、拒否された人の位置と理由を受け取れる",
  async (code) => {
    failure = { status: 409, code };

    expect(await debit()).toEqual({
      outcome: "REJECTED",
      rejectedWinners: expect.arrayContaining([
        { index: 1, reason: "AUTHORIZATION_UNAVAILABLE" },
        { index: 1, reason: "INSUFFICIENT_BALANCE" },
      ]),
    });
  },
);

it.each([
  [404, "RESOURCE_NOT_FOUND", "CRITERION_UNAVAILABLE"],
  [409, "EVALUATION_CRITERION_INACTIVE", "CRITERION_UNAVAILABLE"],
  [403, "ACCESS_TOKEN_CLIENT_MISMATCH", "PROCEDURE_FAILED"],
  [409, "IDEMPOTENCY_KEY_REUSED", "PROCEDURE_FAILED"],
  [413, "REQUEST_BODY_TOO_LARGE", "PROCEDURE_FAILED"],
  [422, "VALIDATION_FAILED", "PROCEDURE_FAILED"],
  [429, "RATE_LIMITED", "RATE_LIMITED"],
])("一括精算の、文書にある失敗の%i %sを区別できる", async (status, code, outcome) => {
  failure = { status, code };

  expect(await debit()).toMatchObject({ outcome });
});

// --------------------------------------------------

interface ReceivedInit {
  method: string;
  headers: Record<string, string>;
  body: string;
}

/** 要求を文書の定義と照らし、文書の定義に沿う応答を返す。 */
function respondAsDocumented(url: string, { method, headers, body }: ReceivedInit) {
  const { pathname } = new URL(url);
  const [, operation] =
    Object.entries(document.paths).find(([template]) =>
      new RegExp(`^${template.replaceAll(/\{\w+\}/g, "[^/]+")}$`).test(pathname),
    ) ?? [];
  const { parameters = [], requestBody, responses } = operation![method.toLowerCase()]!;
  const requiredHeaders = parameters.filter(
    (parameter) => parameter.in === "header" && parameter.required,
  );
  expect(Object.keys(headers)).toEqual(
    expect.arrayContaining(requiredHeaders.map(({ name }) => name)),
  );
  const request: unknown = JSON.parse(body);
  expect(findViolations(getSchema(requestBody, "application/json"), request)).toEqual([]);

  if (failure) {
    const { status, code } = failure;
    const schema = getSchema(responses[status]!, "application/problem+json");
    expect(schema.properties!.code!.enum).toContain(code);
    // 拒否された落札者は、Pointsと同じく、人ごとの理由がある失敗にだけ付ける。
    const { rejectedWinners } = schema.properties!;
    const [rejections] =
      rejectedWinners && ["AUTHORIZATION_UNAVAILABLE", "INSUFFICIENT_BALANCE"].includes(code)
        ? createSamples(rejectedWinners)
        : [];
    return Response.json({ status, code, rejectedWinners: rejections }, { status });
  }
  const bodies = createSamples(getSchema(responses["200"]!, "application/json")) as {
    data: unknown;
  }[];
  const [sample] = bodies;
  const { types } = request as { types?: unknown[] };
  // Pointsは要求した種類だけを返すため、ほかの種類の要素は、要求した種類に置き換える。
  if (types) {
    sample!.data = (sample!.data as { type: unknown }[]).map((item) =>
      types.includes(item.type) ? item : { ...item, type: types[0] },
    );
  }
  return Response.json(sample);
}

function getSchema({ content }: { content: Record<string, { schema: Schema }> }, type: string) {
  return resolveReference(content[type]!.schema);
}

function resolveReference(schema: Schema): Schema {
  return schema.$ref ? document.components.schemas[schema.$ref.split("/").at(-1)!]! : schema;
}

/**
 * 定義に沿う値を、列挙値・`null`・省略できる項目の有無がそれぞれ一度は現れるように作る。
 * 配列は、要素の全種類を並べた1件とする。
 */
function createSamples(reference: Schema): unknown[] {
  const schema = resolveReference(reference);
  if ("const" in schema) return [schema.const];
  if (schema.enum) return schema.enum;
  const alternatives = schema.anyOf ?? schema.oneOf;
  if (alternatives) return alternatives.flatMap(createSamples);
  switch (schema.type) {
    case "string":
      return [schema.format === "date-time" ? "2026-12-24T00:00:00.000Z" : "1"];
    case "integer":
    case "number":
      return [1];
    case "boolean":
      return [true, false];
    case "null":
      return [null];
    case "array":
      return [createSamples(schema.items!)];
    case "object": {
      const properties = Object.entries(schema.properties!).map(
        ([name, property]) =>
          [
            name,
            [...createSamples(property), ...(schema.required?.includes(name) ? [] : [undefined])],
          ] as const,
      );
      const count = Math.max(...properties.map(([, samples]) => samples.length));
      return Array.from({ length: count }, (_, index) =>
        Object.fromEntries(
          properties.map(([name, samples]) => [name, samples[index % samples.length]]),
        ),
      );
    }
    default:
      throw new Error(`Unsupported schema: ${JSON.stringify(schema)}`);
  }
}

/** 要求の値が定義に合わない箇所を返す。文書にない項目は、名前の誤りとみなす。 */
function findViolations(reference: Schema, value: unknown, path = "body"): string[] {
  const schema = resolveReference(reference);
  if (schema.enum) return schema.enum.includes(value) ? [] : [path];
  if (schema.type === "object") {
    const entries = Object.entries(value as object);
    const missing = (schema.required ?? []).filter((name) => !(name in (value as object)));
    return [
      ...missing.map((name) => `${path}.${name}`),
      ...entries.flatMap(([name, child]) => {
        const property = schema.properties?.[name];
        return property ? findViolations(property, child, `${path}.${name}`) : [`${path}.${name}`];
      }),
    ];
  }
  if (schema.type === "array") {
    if (!Array.isArray(value) || !isWithin(value.length, schema.minItems, schema.maxItems)) {
      return [path];
    }
    return value.flatMap((item, index) => findViolations(schema.items!, item, `${path}[${index}]`));
  }
  if (schema.type === "integer") {
    return Number.isInteger(value) && isWithin(value as number, schema.minimum, schema.maximum)
      ? []
      : [path];
  }
  if (typeof value !== schema.type) return [path];
  return schema.pattern && !new RegExp(schema.pattern).test(value as string) ? [path] : [];
}

function isWithin(value: number, minimum = -Infinity, maximum = Infinity): boolean {
  return minimum <= value && value <= maximum;
}
