import * as v from "valibot";

import { ExternalServiceError } from "../../usecases/ports/external-service-error.ts";
import type {
  PointsFailure,
  PointsGateway,
  PointsResult,
} from "../../usecases/ports/points-gateway.ts";
import { requestResource } from "../auth/oauth-client.ts";
import type { PointsToken, PointsTokens } from "./points-tokens.ts";

/** 検索の1ページの件数。Pointsが受け付ける値から選ぶ。 */
const SEARCH_PAGE_SIZE = 20;

/** 本人の認可の確定失効を示す、`403`のコード。 */
const EXPIRED_AUTHORIZATION_CODES = ["ACCOUNT_CLOSED", "INSUFFICIENT_SCOPE"];

/** Pointsの応答のうち、結果の判定に使う部分。 */
interface PointsResponse {
  status: number;
  body: unknown;
  /** 失敗の応答の、Problem Detailsの`code`。 */
  code: string | undefined;
  /** 失敗の応答の、PointsのリクエストID。 */
  requestId: string | undefined;
  retryAfter: string | undefined;
}

/**
 * Pointsの資源APIから、連携した名義で情報を取得する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#pointsmarkets連携
 */
export class PointsApi implements PointsGateway {
  readonly #tokens: Pick<PointsTokens, "get" | "renew" | "expire">;

  constructor(tokens: Pick<PointsTokens, "get" | "renew" | "expire">) {
    this.#tokens = tokens;
  }

  async listBalances(pointsConnectionId: string) {
    const result = await this.#query(
      pointsConnectionId,
      { path: "/me/point-balances", body: {} },
      balancesSchema,
    );
    return result.outcome === "SUCCEEDED" ? { ...result, data: result.data.data } : result;
  }

  async searchItems(pointsConnectionId: string, { q, page }: { q?: string; page: number }) {
    const result = await this.#query(
      pointsConnectionId,
      {
        path: "/search",
        body: {
          q,
          page,
          types: ["POINT_PACKAGE", "EVALUATION_CRITERION"],
          statusFilter: "ACTIVE",
          pageSize: SEARCH_PAGE_SIZE,
        },
      },
      searchSchema,
    );
    if (result.outcome !== "SUCCEEDED") return result;
    const { data: items, meta } = result.data;
    return { ...result, data: { items, ...meta } };
  }

  async getPointPackage(pointsConnectionId: string, pointPackageId: string) {
    const result = await this.#query(
      pointsConnectionId,
      { path: `/point-packages/${encodeURIComponent(pointPackageId)}`, body: {} },
      itemSchema,
      {
        RESOURCE_NOT_FOUND: "ITEM_NOT_FOUND",
        POINT_PACKAGE_LIMIT_EXCEEDED: "PACKAGE_LIMIT_EXCEEDED",
      },
    );
    return result.outcome === "SUCCEEDED" ? { ...result, data: result.data.data } : result;
  }

  async getEvaluationCriterion(pointsConnectionId: string, evaluationCriterionId: string) {
    const result = await this.#query(
      pointsConnectionId,
      { path: `/evaluation-criteria/${encodeURIComponent(evaluationCriterionId)}`, body: {} },
      itemSchema,
      { RESOURCE_NOT_FOUND: "ITEM_NOT_FOUND" },
    );
    return result.outcome === "SUCCEEDED" ? { ...result, data: result.data.data } : result;
  }

  /**
   * 資源APIを呼び、成功の本文を検証して返す。
   * Access Tokenが拒否されたら、トークンを1回だけ更新して送り直す。
   * `rejections`には、操作ごとに区別する拒否を、Pointsのコードをキーにして渡す。
   */
  async #query<Schema extends v.GenericSchema, const Rejection extends string = never>(
    pointsConnectionId: string,
    request: { path: string; body: object },
    schema: Schema,
    rejections: Record<string, Rejection> = {},
  ): Promise<PointsResult<v.InferOutput<Schema>, Rejection>> {
    let current = await this.#tokens.get(pointsConnectionId);
    if (current.outcome !== "AVAILABLE") return current;
    let response = await sendQuery(current.token, request);
    if (isAccessTokenRejected(response)) {
      current = await this.#tokens.renew(current.token);
      if (current.outcome !== "AVAILABLE") return current;
      response = await sendQuery(current.token, request);
    }
    if ("outcome" in response) return response;

    const { status, code, requestId, body, retryAfter } = response;
    if (
      isAccessTokenRejected(response) ||
      (status === 403 && code && EXPIRED_AUTHORIZATION_CODES.includes(code))
    ) {
      await this.#tokens.expire(current.token);
      return { outcome: "LINK_REQUIRED" };
    }
    const rejection = code && rejections[code];
    if (rejection) {
      return { outcome: rejection } as PointsResult<v.InferOutput<Schema>, Rejection>;
    }
    if (status !== 200) {
      const cause = new ExternalServiceError({ status, code, requestId });
      return { outcome: "UNAVAILABLE", retryAfter, cause };
    }
    const parsed = v.safeParse(schema, body);
    return parsed.success
      ? { outcome: "SUCCEEDED", data: parsed.output }
      : { outcome: "UNAVAILABLE", cause: new v.ValiError(parsed.issues) };
  }
}

// --------------------------------------------------

/** 資源APIを呼ぶ。応答を受け取れないか、成功の本文がJSONでなければ、一時的な障害とする。 */
async function sendQuery(
  { client, accessToken }: PointsToken,
  { path, body }: { path: string; body: object },
): Promise<PointsResponse | PointsFailure> {
  try {
    const response = await requestResource(client, {
      method: "QUERY",
      url: `${client.resource}${path}`,
      accessToken,
      body,
    });
    const responseBody: unknown = response.ok
      ? await response.json()
      : await response.json().catch(() => undefined);
    const problem = v.is(problemSchema, responseBody) ? responseBody : undefined;
    return {
      status: response.status,
      body: responseBody,
      code: problem?.code,
      requestId: problem?.requestId,
      retryAfter: response.headers.get("Retry-After") ?? undefined,
    };
  } catch (cause) {
    return { outcome: "UNAVAILABLE", cause };
  }
}

function isAccessTokenRejected(response: PointsResponse | PointsFailure): boolean {
  return (
    "status" in response && response.status === 401 && response.code === "INVALID_ACCESS_TOKEN"
  );
}

// --------------------------------------------------

const problemSchema = v.object({ code: v.string(), requestId: v.optional(v.string()) });

const statusSchema = v.picklist(["ACTIVE", "INACTIVE"]);

const balancesSchema = v.object({
  data: v.array(
    v.object({
      evaluationCriterionId: v.string(),
      name: v.string(),
      status: statusSchema,
      minimumUnit: v.string(),
      balance: v.string(),
    }),
  ),
});

const searchSchema = v.object({
  data: v.array(
    v.object({
      type: v.picklist(["POINT_PACKAGE", "EVALUATION_CRITERION"]),
      id: v.string(),
      name: v.string(),
      isPublic: v.boolean(),
      status: statusSchema,
      editable: v.boolean(),
      description: v.nullable(v.string()),
      createdAt: v.string(),
      minimumUnit: v.nullable(v.string()),
      transferEnabled: v.nullable(v.boolean()),
      exchangeEnabled: v.nullable(v.boolean()),
      buyNowEnabled: v.nullable(v.boolean()),
      autoDistributionMode: v.nullable(v.picklist(["OWN_SHARE", "ADDITIONAL_ISSUANCE"])),
    }),
  ),
  meta: v.object({ page: v.number(), pageSize: v.number(), hasNext: v.boolean() }),
});

const itemSchema = v.object({
  data: v.object({
    id: v.string(),
    name: v.string(),
    isPublic: v.boolean(),
    status: statusSchema,
    calculation: v.array(
      v.object({
        evaluationCriterionId: v.string(),
        weight: v.number(),
        minimumUnit: v.string(),
        status: statusSchema,
        buyNowEnabled: v.boolean(),
        isPublic: v.boolean(),
        anonymized: v.boolean(),
        name: v.string(),
      }),
    ),
  }),
});
