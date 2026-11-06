import type { Env, Hono, MiddlewareHandler, Schema } from "hono";
import { type ConversionConfig, toJsonSchema } from "@valibot/to-json-schema";
import {
  ALLOWED_METHODS,
  type DescribeRouteOptions,
  generateSpecs,
  type HandlerUniqueProperty,
  resolver,
  uniqueSymbol,
  validator,
} from "hono-openapi";
import type * as v from "valibot";

import { problemDetailsSchema } from "../../shared/contracts/problem-details";
import { DOCUMENTED_INPUT } from "../../shared/schemas/common";
import type { OAuthScope, PointsScope } from "../../shared/utils/oauth-scopes";

/**
 * 要求のValibotの定義をJSON Schemaへ変える`@valibot/to-json-schema`の設定。
 * 変換後の値でなく受け付ける入力を出すため、最初の型の変換の前までを変換する。
 * `v.trim()`・`v.check()`などJSON Schemaで表せない処理は、例外にせず出力から外す。
 * ファイルの項目は、CSVのファイルとして出す。
 * 件数を先に検査する配列（`boundedArray()`）や独自に検証する項目は、変換が途中で止まるため、メタデータに渡した入力の定義を出す。
 * @see ../../shared/schemas/common.ts
 */
const REQUEST_SCHEMA_CONVERSION = {
  typeMode: "input",
  errorMode: "ignore",
  overrideSchema: ({ valibotSchema }) =>
    valibotSchema.type === "file" ? { type: "string", contentMediaType: "text/csv" } : undefined,
  overrideAction: ({ valibotAction }) => {
    if (!("metadata" in valibotAction)) return undefined;
    const metadata = valibotAction.metadata as { [DOCUMENTED_INPUT]?: v.GenericSchema };
    const documented = metadata[DOCUMENTED_INPUT];
    if (documented === undefined) return undefined;
    const { $schema: _, ...schema } = toJsonSchema(documented, REQUEST_SCHEMA_CONVERSION);
    return schema;
  },
} satisfies ConversionConfig;

/**
 * hono-openapiの`validator()`に、Pointsの要求の文書の設定を渡して検証のミドルウェアを作る。
 * 検証は`validator()`の中の`sValidator()`が行い、`hook`で失敗を変換する。
 * フォームの本文はmultipartだけを受け付けるため、文書の形式も`multipart/form-data`だけにする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpメソッドと入力
 * @see ./openapi.test.ts
 */
export const requestValidator = ((
  ...[target, schema, hook, options]: Parameters<typeof validator>
) =>
  validator(target, schema, hook, {
    ...(target === "form" ? { media: "multipart/form-data" } : {}),
    options: REQUEST_SCHEMA_CONVERSION,
    ...options,
  })) as typeof validator;

// --------------------------------------------------

/**
 * 経路のOpenAPIのsecurity要件。
 */
type SecurityRequirements = NonNullable<DescribeRouteOptions["security"]>;

/**
 * OpenAPIのsecurity schemeの名前。
 */
const OAUTH_SCHEME = "oauth";
const COOKIE_SESSION_SCHEME = "cookieSession";

/**
 * Points APIの認証の方式。
 * 外部アプリはDPoPに結び付いたOAuthのAccess Token、Points画面は同一originのCookieセッションで呼ぶ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 */
const SECURITY_SCHEMES = {
  [OAUTH_SCHEME]: {
    type: "oauth2",
    description:
      'DPoP-bound access token. Send "Authorization: DPoP <access token>" and a DPoP proof signed with EdDSA.',
    flows: {
      authorizationCode: {
        authorizationUrl: "/api/auth/oauth2/authorize",
        tokenUrl: "/api/auth/oauth2/token",
        refreshUrl: "/api/auth/oauth2/token",
        scopes: {
          openid: "Identify the Points user by the sub of the access token.",
          profile: "Get the display name of the user.",
          offline_access: "Get a refresh token to continue while the user is away.",
          "points:read": "Read points, notifications, and settings.",
          "points:edit": "Change data without admin permissions.",
          "points:admin": "Change data with admin permissions.",
        } satisfies Record<OAuthScope, string>,
      },
    },
  },
  [COOKIE_SESSION_SCHEME]: {
    type: "apiKey",
    in: "cookie",
    name: "__Secure-points.session_token",
    description: "Session of the Points web app on the same origin.",
  },
} as const;

// --------------------------------------------------

/**
 * `scope`のOAuth認証か、Cookieセッションを求める経路のsecurity要件。
 */
export function scopeSecurity(scope: PointsScope): SecurityRequirements {
  return [{ [OAUTH_SCHEME]: [scope] }, { [COOKIE_SESSION_SCHEME]: [] }];
}

/**
 * 本人認証を任意とする公開の取得のsecurity要件。
 * OAuth認証は、`points:read`があれば本人として扱う。
 */
export const OPTIONAL_READ_SECURITY: SecurityRequirements = [
  {},
  { [OAUTH_SCHEME]: ["points:read"] },
  { [COOKIE_SESSION_SCHEME]: [] },
];

/**
 * Cookieセッションだけを受け付ける経路のsecurity要件。
 */
export const COOKIE_SESSION_SECURITY: SecurityRequirements = [{ [COOKIE_SESSION_SCHEME]: [] }];

/**
 * 本人認証を使わない経路のsecurity要件。
 * 一括精算のように本文で認証する経路にも使う。
 */
export const NO_SECURITY: SecurityRequirements = [];

/**
 * 要求を検査するミドルウェアへ、その検査に当たるOpenAPIの操作の記述を持たせる。
 * hono-openapiは、経路の各ミドルウェアの`uniqueSymbol`の`spec`を、その経路の操作へまとめる。
 * 認証のsecurity要件、本文の必須、必須のヘッダーを、検査と同じ場所で決めて食い違わないようにする。
 * @see ./openapi.test.ts
 */
export function documentMiddleware<M extends MiddlewareHandler>(
  middleware: M,
  spec: DescribeRouteOptions,
): M {
  return Object.assign(middleware, { [uniqueSymbol]: { spec } satisfies HandlerUniqueProperty });
}

/**
 * 本文の形式と容量を検査するミドルウェアが持つ、OpenAPIの操作の記述を作る。
 * 本文を必ず求め、本文の形式は空にして、同じ経路の`requestValidator()`が出す形式とまとめる。
 * `tooLarge`は、容量の上限を超えたときの413の説明とする。
 */
export function requiredRequestBody(tooLarge: string): DescribeRouteOptions {
  return {
    requestBody: { required: true, content: {} },
    responses: problemResponses({ 413: tooLarge, 415: "Content type unsupported" }),
  };
}

// --------------------------------------------------

/**
 * 要求を検証する操作の、検証の失敗の説明。
 * hono-openapiは`validator()`の記述に応答を持たせられないため、`requestValidator()`を使う経路の`problemResponses()`へ広げる。
 */
export const VALIDATION_PROBLEMS = { 422: "Validation failed" };

/**
 * Accountsとのやり取りに依存する操作の、Accountsの失敗の説明。
 * 通信の失敗・時間切れ・不正な応答を、503・504・502で返す。
 * @see ../usecases/accounts-connections/accounts-dependency-failure.ts
 */
export const ACCOUNTS_DEPENDENCY_PROBLEMS = {
  502: "Accounts returned an invalid response",
  503: "Accounts is unavailable",
  504: "Accounts timed out",
};

/**
 * JSONの本文を返す成功の応答を作る。
 * `schema`は、`shared/contracts/`の成功の本文の定義とする。
 */
export function jsonResponse(description: string, schema: v.GenericSchema) {
  return { description, content: { "application/json": { schema: resolver(schema) } } };
}

/**
 * 状態コードごとの説明から、Problem Detailsの失敗の応答を作る。
 * 拡張項目を持つ操作は、その本文の`schema`を渡す。
 */
export function problemResponses(
  descriptions: Record<number, string>,
  schema: v.GenericSchema = problemDetailsSchema,
): NonNullable<DescribeRouteOptions["responses"]> {
  return Object.fromEntries(
    Object.entries(descriptions).map(([status, description]) => [
      status,
      { description, content: { "application/problem+json": { schema: resolver(schema) } } },
    ]),
  );
}

// --------------------------------------------------

/**
 * 全操作に出す、操作の記述の既定。
 * レート制限はアプリ全体のミドルウェアが掛けるため、429を全操作へ出す。
 * 経路の`describeRoute()`に同じ状態コードがあれば、経路の説明を使う。
 * @see ./middleware/rate-limit-middleware.ts
 */
const DEFAULT_OPERATION: DescribeRouteOptions = {
  responses: problemResponses({ 429: "Rate limited" }),
};

/**
 * Points APIのOpenAPI 3.2の文書を、Honoの経路とValibotの定義から作る。
 * `describeRoute()`を付けた経路だけを出力し、Better Authの経路と`/.well-known`は含めない。
 * 入力の誤りの応答は経路ごとに書くため、hono-openapiの既定の400の応答は出力しない。
 * 検査のミドルウェアが共通に返す失敗は、`documentMiddleware()`でそのミドルウェアが持つ。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpリクエストhttpレスポンス
 * @see ./openapi.test.ts
 */
export function generateOpenApiDocument<E extends Env, S extends Schema, P extends string>(
  app: Hono<E, S, P>,
) {
  return generateSpecs(app, {
    documentation: {
      openapi: "3.2.0",
      info: {
        title: "Freeism Points API",
        description:
          "API of Freeism Points for the Points web app and external apps such as Freeism Markets.",
        version: "0.2.1",
      },
      components: { securitySchemes: SECURITY_SCHEMES },
    },
    defaultValidationErrorResponse: false,
    defaultOptions: Object.fromEntries(
      ALLOWED_METHODS.map((method) => [method, DEFAULT_OPERATION]),
    ),
  });
}
