import { type ConversionConfig, toJsonSchema } from "@valibot/to-json-schema";
import type { Context, Hono, MiddlewareHandler } from "hono";
import {
  type DescribeRouteOptions,
  generateSpecs,
  type HandlerUniqueProperty,
  resolver,
  type ResponsesWithResolver,
  uniqueSymbol,
} from "hono-openapi";
import { matchedRoutes } from "hono/route";
import { findTargetHandler } from "hono/utils/handler";
import type * as v from "valibot";

import type { ApiErrorCode } from "../../shared/contracts/error-codes.ts";
import { problemDetailsSchema } from "../../shared/contracts/problem-details.ts";
import { DOCUMENTED_INPUT } from "../../shared/contracts/requests.ts";
import type { AppEnv } from "./app-env.ts";
import { API_ERROR_STATUS } from "./problem-details.ts";

/**
 * ミドルウェアに、そのミドルウェアが検査する内容の文書を持たせる。
 * 経路の`describeRoute()`に書かなくても、掛けた全操作の文書に出る。
 */
export function withDocumentation<Middleware extends MiddlewareHandler<any, any, any>>(
  middleware: Middleware,
  spec: DescribeRouteOptions,
): Middleware {
  return Object.assign(middleware, { [uniqueSymbol]: { spec } satisfies HandlerUniqueProperty });
}

/** 成功の応答の文書を作る。 */
export function documentSuccess(
  status: 200 | 201 | 202,
  description: string,
  body: v.GenericSchema,
): ResponsesWithResolver {
  return {
    [status]: { description, content: { "application/json": { schema: resolver(body) } } },
  };
}

/** 失敗の応答の文書を、同じ状態コードのエラーコードをまとめて作る。 */
export function documentProblems(...codes: ApiErrorCode[]): ResponsesWithResolver {
  const codesByStatus = Object.groupBy(codes, (code) => API_ERROR_STATUS[code]);
  return Object.fromEntries(
    Object.entries(codesByStatus).map(([status, sameStatusCodes]) => [
      status,
      {
        description: sameStatusCodes!.map((code) => `\`${code}\``).join("\n\n"),
        content: { "application/problem+json": { schema: resolver(problemDetailsSchema) } },
      },
    ]),
  );
}

/**
 * 要求の定義を、型を変える前の入力の形で文書へ出す設定。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpとapi
 */
export const REQUEST_CONVERSION: ConversionConfig = {
  typeMode: "input",
  errorMode: "ignore",
  overrideSchema: ({ valibotSchema }) =>
    valibotSchema.type === "file" ? { type: "string", contentMediaType: "text/csv" } : undefined,
  overrideAction: ({ valibotAction }) => {
    if (valibotAction.type !== "metadata") return undefined;
    const { metadata } = valibotAction as v.MetadataAction<unknown, Record<string, unknown>>;
    const documentedInput = metadata[DOCUMENTED_INPUT] as v.GenericSchema | undefined;
    return documentedInput && toJsonSchema(documentedInput, REQUEST_CONVERSION);
  },
};

// --------------------------------------------------

/** 要求に一致した経路の`operationId`を返す。 */
export function findOperationId(c: Context): string | undefined {
  for (const { handler } of matchedRoutes(c)) {
    const property = (findTargetHandler(handler) as { [uniqueSymbol]?: HandlerUniqueProperty })[
      uniqueSymbol
    ];
    const operationId = property && "spec" in property && property.spec.operationId;
    if (typeof operationId === "string") return operationId;
  }
  return undefined;
}

/** 全操作が、共通枠の回数制限で返す失敗。 */
const RATE_LIMITED_RESPONSE = { responses: documentProblems("RATE_LIMITED") };

/**
 * Markets独自APIのOpenAPI 3.2の文書を作る。
 * 認証を検査するミドルウェアのない操作には、文書の先頭の`security`が当たり、未ログインでも呼べることを表す。
 */
export function createOpenApiDocument(app: Hono<AppEnv>) {
  return generateSpecs(app, {
    documentation: {
      openapi: "3.2.0",
      info: {
        title: "Freeism Markets API",
        version: "0.2.1",
        description: "Auctions settled with Freeism Points.",
      },
      servers: [{ url: "https://markets.freeism.app" }],
      security: [{}, { cookieSession: [] }],
      components: {
        securitySchemes: {
          cookieSession: {
            type: "apiKey",
            in: "cookie",
            name: "__Secure-markets.session_token",
            description: "Session cookie issued when a user signs in on the Markets website.",
          },
        },
      },
    },
    defaultOptions: {
      GET: RATE_LIMITED_RESPONSE,
      QUERY: RATE_LIMITED_RESPONSE,
      POST: RATE_LIMITED_RESPONSE,
      PUT: RATE_LIMITED_RESPONSE,
      PATCH: RATE_LIMITED_RESPONSE,
      DELETE: RATE_LIMITED_RESPONSE,
    },
    defaultValidationErrorResponse: false,
    sortParameters: true,
  });
}
