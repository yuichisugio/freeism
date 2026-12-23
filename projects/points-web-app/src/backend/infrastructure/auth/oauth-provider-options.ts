import { oauthProvider } from "@better-auth/oauth-provider";
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { jwt } from "better-auth/plugins/jwt";
import * as v from "valibot";

import { OAUTH_SCOPES } from "../../../shared/utils/oauth-scopes";
import { jwksSchema } from "../../domain/oauth-clients/oauth-client";
import { isOperableUser } from "../../domain/users/app-admin";
import type { PointsStatus } from "../../domain/users/points-user";

/**
 * DPoP proofで受け付ける署名方式。
 * Token取得・資源API・UserInfo・refreshで共通とする。
 */
export const DPOP_SIGNING_ALGORITHMS = ["EdDSA"] as const;

/**
 * OAuth Providerの画面のパス。
 * 認可要求にログインが必要なときと、外部アプリがアカウントの選択を求めたときはログイン画面へ、同意が必要なときは同意画面へ、署名付きのクエリを付けて移す。
 */
const LOGIN_PAGE_PATH = "/login";
const CONSENT_PAGE_PATH = "/oauth/consent";

/**
 * JWT署名鍵の更新間隔（秒）。
 * 旧鍵の検証の猶予は、標準の30日のままとする。
 */
const JWKS_ROTATION_INTERVAL_SECONDS = 2_592_000;

/**
 * Access Token（JWT）の有効期間（秒）。
 */
const ACCESS_TOKEN_EXPIRES_IN_SECONDS = 900;

/**
 * Refresh Tokenの有効期間（秒）。
 * 更新のたびに発行し直すRefresh Tokenから数える。
 */
const REFRESH_TOKEN_EXPIRES_IN_SECONDS = 7_776_000;

/**
 * 入れ替え済みのRefresh Tokenで、同じ応答を返し直す猶予（秒）。
 */
const REFRESH_TOKEN_REUSE_INTERVAL_SECONDS = 30;

/**
 * Token発行の経路の回数制限（秒と回数）。
 * 外部サービスのサーバーは、大勢の利用者のTokenを同じ接続元から続けて更新するため、共通枠と同じ60秒600回とする。
 */
const TOKEN_RATE_LIMIT = { window: 60, max: 600 };

/**
 * Points独自APIに置き換える、OAuth Providerのクライアント管理・同意画面のアプリ情報の標準のHTTP経路と、セッションからJWTを出すJWTプラグインの経路。
 * サーバーからの`auth.api.*`の呼び出しは、`disabledPaths`の影響を受けない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#better-auth共通設定
 */
export const OAUTH_PROVIDER_DISABLED_PATHS = [
  "/token",
  "/oauth2/create-client",
  "/oauth2/get-client",
  "/oauth2/get-clients",
  "/oauth2/update-client",
  "/oauth2/client/rotate-secret",
  "/oauth2/delete-client",
  "/oauth2/public-client",
] as const;

/**
 * Points APIの資源の識別子（RFC 8707の`resource`）を返す。
 * Access Tokenの`aud`と、資源メタデータの`resource`に使う。
 */
export function pointsApiResource(origin: string): string {
  return `${origin}/api/v1`;
}

/**
 * Pointsを認可サーバーにする、JWTプラグインとOAuth Providerを作る。
 * JWTはEd25519で署名し、issuerはPointsのoriginとする。
 * セッションからJWTを出さないよう、`get-session`の`set-auth-jwt`ヘッダーを付けない。
 * Points APIの資源はDPoPの鍵に結び付くTokenだけを発行し、クライアントと資源の紐付けの行は作らない。
 * 退会済み・ログイン停止中の本人の認可コードの交換とRefresh Tokenの更新は、Tokenを作る前に`invalid_grant`で拒否する。
 * アカウントの選択は、外部アプリが`prompt=select_account`で求めたときだけ、ログイン画面で行う。
 * 本人が同意を取り消すと、その本人とクライアントのRefresh Tokenと不透明なAccess Tokenも消す。
 * クライアントが標準の`rotate-keys`で送る公開鍵は、登録と同じ条件で検査する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#access-tokenとresource-apiの検証
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#同意と連携の開始
 * @see ./oauth-provider.worker.test.ts
 * @see ../../http/routes/oauth-consent-routes.worker.test.ts
 */
export function createOAuthProviderPlugins(origin: string) {
  return [
    jwt({
      jwt: { issuer: origin },
      jwks: {
        keyPairConfig: { alg: "EdDSA", crv: "Ed25519" },
        rotationInterval: JWKS_ROTATION_INTERVAL_SECONDS,
      },
      disableSettingJwtHeader: true,
    }),
    oauthProvider({
      scopes: [...OAUTH_SCOPES],
      grantTypes: ["authorization_code", "refresh_token"],
      accessTokenExpiresIn: ACCESS_TOKEN_EXPIRES_IN_SECONDS,
      refreshTokenExpiresIn: REFRESH_TOKEN_EXPIRES_IN_SECONDS,
      refreshTokenReuseInterval: REFRESH_TOKEN_REUSE_INTERVAL_SECONDS,
      rateLimit: { token: TOKEN_RATE_LIMIT },
      allowClientKeyRotation: true,
      dpop: { signingAlgorithms: [...DPOP_SIGNING_ALGORITHMS] },
      resources: [
        {
          identifier: pointsApiResource(origin),
          name: "Points API",
          dpopBoundAccessTokensRequired: true,
        },
      ],
      enforcePerClientResources: false,
      clientReference: ({ session }) =>
        typeof session?.activeOrganizationId === "string"
          ? session.activeOrganizationId
          : undefined,
      loginPage: LOGIN_PAGE_PATH,
      consentPage: CONSENT_PAGE_PATH,
      selectAccount: { page: LOGIN_PAGE_PATH, shouldRedirect: () => false },
      customTokenResponseFields: ({ user }) => {
        if (user) rejectUnavailableTokenOwner(user);
        return {};
      },
    }),
    revokeTokensOnConsentDeletion,
    validateRotatedClientKeys,
  ] as const;
}

// --------------------------------------------------

/**
 * 本人が標準の`/oauth2/delete-consent`で同意を取り消すとき、その本人とクライアントのRefresh Tokenと不透明なAccess Tokenを消す。
 * 標準の同意の取消しは同意の行だけを消すため、取り消した後のRefresh Tokenの更新とUserInfoを止める。
 * 同意は本人のものだけを読み、他人の同意・存在しない同意は何もせず、標準の処理の応答に任せる。
 * 発行済みのJWTは期限（最長15分）まで残るが、資源APIは同意の照合で拒否する。
 * この確認ではセッションを延長せず、延長は経路の本体に任せる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携解除と外部失効
 * @see ./oauth-provider.worker.test.ts
 */
const revokeTokensOnConsentDeletion = {
  id: "points-consent-token-revocation",
  hooks: {
    before: [
      {
        matcher: (ctx) => ctx.path === "/oauth2/delete-consent",
        handler: createAuthMiddleware(async (ctx) => {
          const session = await getSessionFromCtx(ctx, { disableRefresh: true });
          const consentId: unknown = ctx.body?.id;
          if (!session || typeof consentId !== "string") return;
          const consent = await ctx.context.adapter.findOne<{ clientId: string }>({
            model: "oauthConsent",
            where: [
              { field: "id", value: consentId },
              { field: "userId", value: session.user.id },
            ],
            select: ["clientId"],
          });
          if (consent === null) return;
          const where = [
            { field: "userId", value: session.user.id },
            { field: "clientId", value: consent.clientId },
          ];
          await ctx.context.adapter.deleteMany({ model: "oauthAccessToken", where });
          await ctx.context.adapter.deleteMany({ model: "oauthRefreshToken", where });
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;

/**
 * クライアントが標準の`/oauth2/client/rotate-keys`で送る公開鍵を、登録と同じ条件で検査する。
 * 標準の検査はEd25519以外の公開鍵・`kid`のない鍵・件数・大きさを縛らないため、登録の条件を外せないようにする。
 * 条件に合わなければ、標準のJWKSの誤りと同じ`400 invalid_client_metadata`で拒否する。
 * 標準の検査と同じく、client assertionの検証より前に行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 * @see ../../http/routes/oauth-client-routes.worker.test.ts
 */
const validateRotatedClientKeys = {
  id: "points-client-key-rotation-validation",
  hooks: {
    before: [
      {
        matcher: (ctx) => ctx.path === "/oauth2/client/rotate-keys",
        handler: createAuthMiddleware(async (ctx) => {
          if (v.is(jwksSchema, ctx.body?.jwks)) return;
          throw new APIError("BAD_REQUEST", {
            error: "invalid_client_metadata",
            error_description: "jwks must contain 1 to 10 Ed25519 public keys with kid",
          });
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;

/**
 * Tokenの持ち主が退会済み・ログイン停止中なら、`invalid_grant`で拒否する。
 * Pointsの状態とログイン停止は、Userの追加列とAdminプラグインの列から読む。
 */
function rejectUnavailableTokenOwner(user: Record<string, unknown>): void {
  const availability = {
    pointsStatus: user.pointsStatus as PointsStatus,
    banned: user.banned === true,
  };
  if (!isOperableUser(availability)) {
    throw new APIError("BAD_REQUEST", {
      error: "invalid_grant",
      error_description: "The user cannot authorize this client",
    });
  }
}
