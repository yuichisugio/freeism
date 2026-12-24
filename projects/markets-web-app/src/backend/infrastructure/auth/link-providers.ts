import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { genericOAuth, type GenericOAuthConfig } from "better-auth/plugins/generic-oauth";
import { decodeJwt } from "jose";

import {
  type OAuthClient,
  type OAuthClientEnv,
  readAccountsClient,
  readPointsClients,
} from "./oauth-client-config.ts";
import { discoverOAuthServer, getDiscoveryUrl, requestTokens } from "./oauth-client.ts";

/** Points連携の認可とトークンの更新で要求するscope。 */
export const POINTS_SCOPES = ["openid", "offline_access", "points:read", "points:edit"];

/** 連携の種類ごとに異なる、認可要求とトークンの条件。 */
interface LinkProvider {
  client: OAuthClient;
  scopes: string[];
  prompt: GenericOAuthConfig["prompt"];
  resource?: string;
  /** 全scopeの許可とRefresh Tokenがそろわない連携を、失敗にするか。 */
  requiresOfflineAccess: boolean;
}

/**
 * PointsとAccountsを、連携の開始とコールバックの要求でだけ、認証元として登録する。
 * 認証インスタンスの設定には登録しないため、接続先が応答しなくても、ログインとほかの接続先に影響しない。
 * 通常ログインと`/account-info`からは、認証元が見つからない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携の開始
 */
export function linkProviders(env: OAuthClientEnv) {
  const providers = listLinkProviders(env);
  return {
    id: "link-providers",
    hooks: {
      before: [
        {
          matcher: ({ path }) => path === "/link-social" || path === "/callback/:id",
          handler: createAuthMiddleware(async (ctx) => {
            const isLinkStart = ctx.path === "/link-social";
            const providerId = isLinkStart ? ctx.body.provider : ctx.params?.id;
            const provider = providers.find(({ client }) => client.providerId === providerId);
            if (!provider) return;
            try {
              const config = await createProviderConfig(provider);
              const { context } = await genericOAuth({ config: [config] }).init(ctx.context);
              // 配列はほかの要求と共有しているため、書き換えずに、この要求の値だけを差し替える。
              ctx.context.socialProviders = context.socialProviders;
              ctx.context.trustedProviders = [...ctx.context.trustedProviders, providerId];
            } catch (error) {
              ctx.context.logger.error("OAuth provider is unavailable", error);
              // コールバックでは、標準の処理が認証元のない失敗として`errorCallbackURL`へ戻す。
              if (!isLinkStart) return;
              throw new APIError("SERVICE_UNAVAILABLE", {
                code: "DEPENDENCY_UNAVAILABLE",
                message: "The service to link is temporarily unavailable",
              });
            }
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}

// --------------------------------------------------

function listLinkProviders(env: OAuthClientEnv): LinkProvider[] {
  return [
    ...readPointsClients(env).map((client) => ({
      client,
      scopes: POINTS_SCOPES,
      prompt: "select_account" as const,
      resource: client.resource,
      requiresOfflineAccess: true,
    })),
    {
      client: readAccountsClient(env),
      scopes: ["openid"],
      prompt: "consent",
      requiresOfflineAccess: false,
    },
  ];
}

/** 接続先のエンドポイントを確かめ、Generic OAuthの設定を作る。 */
async function createProviderConfig({
  client,
  scopes,
  prompt,
  resource,
  requiresOfflineAccess,
}: LinkProvider): Promise<GenericOAuthConfig> {
  const { token_endpoint: tokenEndpoint } = await discoverOAuthServer(client);
  const resourceParameter = resource ? { resource } : undefined;
  return {
    providerId: client.providerId,
    discoveryUrl: getDiscoveryUrl(client.origin),
    clientId: client.clientId,
    requireIdTokenVerification: true,
    disableSignUp: true,
    disableImplicitSignUp: true,
    accountSubject: ({ profile }) => profile.sub!,
    scopes,
    prompt,
    authorizationUrlParams: resourceParameter,
    getToken: async ({ code, redirectURI, codeVerifier }) => {
      const tokens = await requestTokens(client, tokenEndpoint, {
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectURI,
        code_verifier: codeVerifier!,
        ...resourceParameter,
      });
      if (
        requiresOfflineAccess &&
        !(tokens.refreshToken && scopes.every((scope) => tokens.scopes?.includes(scope)))
      ) {
        throw new Error("Required scopes or refresh token were not granted");
      }
      return tokens;
    },
    // ID Tokenがある場合だけ、標準の処理が検証してから呼ぶ。
    getUserInfo: async ({ idToken }) =>
      idToken ? { sub: decodeJwt(idToken).sub, emailVerified: false } : null,
  };
}
