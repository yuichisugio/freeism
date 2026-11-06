import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import {
  type GenericOAuthConfig,
  type GenericOAuthUserInfo,
  genericOAuth,
} from "better-auth/plugins/generic-oauth";
import { tryGetContext } from "hono/context-storage";
import type { RequestIdVariables } from "hono/request-id";

import { ACCOUNTS_PROVIDER_ID_PREFIX } from "../../../shared/contracts/auth";
import {
  connectionIdOf,
  providerIdOf,
} from "../../domain/accounts-connections/accounts-connection";
import type { AccountsConnectionRepository } from "../../usecases/ports/accounts-connection-repository";
import type { AccountsConnectionSecret } from "../../usecases/ports/accounts-gateway";
import type { AuditEntry, LogWriter } from "../../usecases/ports/log-writer";
import { exchangeAccountsAuthorizationCode } from "../accounts/accounts-authorization-code";
import { ACCOUNTS_REQUEST_TIMEOUT_MS } from "../accounts/accounts-http";
import { loadAccountsKeyEncryptionKey } from "../accounts/accounts-key-vault";
import { openAccountsTokenRequest } from "../accounts/accounts-token-client";
import { decodeBase64Url } from "../accounts/base64url";

/**
 * Accounts連携に使う依存。
 * 接続先は要求ごとにD1から読み、秘密鍵はトークン要求の直前に`keyEncryptionKey`で復号する。
 */
export interface AccountsLinkingOptions {
  environment: string;
  keyEncryptionKey: string;
  connections: Pick<AccountsConnectionRepository, "findActiveSecret">;
  logWriter: LogWriter;
}

/**
 * Accountsのcallbackを受ける標準の経路。
 * `/callback/:id/oauth-proxy`は、OAuth Proxyを経由した連携をPRプレビューで完了する経路とする。
 */
const CALLBACK_PATHS: ReadonlySet<string | undefined> = new Set([
  "/callback/:id",
  "/callback/:id/oauth-proxy",
]);

/**
 * 接続先ごとの認証元を、要求ごとにBetter Authへ登録するプラグインを作る。
 * `/link-social`（`provider`が`accounts-*`）と`accounts-*`のcallbackの要求だけで利用可能（`ACTIVE`）な接続先を1件読み、Generic OAuthの認証元として`socialProviders`へ加え、`trustedProviders`へも加える。
 * 利用可能でなければ何も加えず、標準の`PROVIDER_NOT_FOUND`・`oauth_provider_not_found`に任せる。
 * OAuth Proxyのcallbackが認証元を探す前に加えるため、`oAuthProxy`より前に並べる。
 * 連携の成功と解除は、Account行の作成・更新・削除の後にDBフックで、識別子を含めずに監査ログへ記録する。
 * 連携の拒否は、callbackの戻り先の`error`で記録する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#監査ログ
 * @see ./accounts-linking.worker.test.ts
 * @see ./accounts-linking-oauth-proxy.worker.test.ts
 */
export function accountsLinking({
  environment,
  keyEncryptionKey,
  connections,
  logWriter,
}: AccountsLinkingOptions) {
  /**
   * Accounts連携・解除の結果を、監査ログへ記録する。
   * 通信IDは、Better Authを呼んだHonoの要求の文脈から読む。
   */
  function audit(entry: Pick<AuditEntry, "operation" | "outcome" | "code">): void {
    logWriter.audit({
      environment,
      requestId: tryGetContext<{ Variables: RequestIdVariables }>()?.var.requestId,
      resourceType: "ACCOUNTS_LINK",
      ...entry,
    });
  }

  /**
   * 作成・更新したAccount行がAccounts連携なら、連携の成功を記録する。
   */
  async function auditLinked(account: { providerId: string }): Promise<void> {
    if (!isAccountsProviderId(account.providerId)) return;
    audit({ operation: "linkAccountsUser", outcome: "SUCCESS", code: "OK" });
  }

  return {
    id: "accounts-linking",
    init: () => ({
      options: {
        databaseHooks: {
          account: {
            // 連携の作成と、同じAccountsユーザーでの再連携の更新は、標準のcallbackだけが行う。
            create: { after: auditLinked },
            update: { after: auditLinked },
            delete: {
              // 連携の解除は標準の`unlinkAccount`だけが標準の削除で行う。
              after: async (account) => {
                if (!isAccountsProviderId(account.providerId)) return;
                audit({ operation: "unlinkAccountsUser", outcome: "SUCCESS", code: "OK" });
              },
            },
          },
        },
      },
    }),
    hooks: {
      before: [
        {
          matcher: (ctx) => accountsProviderIdOf(ctx) !== null,
          handler: createAuthMiddleware(async (ctx) => {
            const providerId = accountsProviderIdOf(ctx) ?? "";
            const connection = await connections.findActiveSecret(connectionIdOf(providerId));
            if (connection === null) return;
            // OAuth Proxyの完了の経路は、認証元を使わず連携だけを保存する。
            if (ctx.path !== "/callback/:id/oauth-proxy") {
              const generic = genericOAuth({
                config: [providerConfigOf(connection, keyEncryptionKey)],
              });
              // 要求ごとの文脈の複製は配列を共有するため、新しい配列で置き換える。
              ctx.context.socialProviders = (
                await generic.init(ctx.context)
              ).context.socialProviders;
            }
            ctx.context.trustedProviders = [...ctx.context.trustedProviders, providerId];
          }),
        },
      ],
      after: [
        {
          matcher: (ctx) => CALLBACK_PATHS.has(ctx.path) && isAccountsProviderId(ctx.params?.id),
          handler: createAuthMiddleware(async (ctx) => {
            const location = ctx.context.responseHeaders?.get("location") ?? "";
            const error = new URL(location, ctx.context.baseURL).searchParams.get("error");
            if (error === null) return;
            audit({ operation: "linkAccountsUser", outcome: "REJECTED", code: error });
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}

/**
 * Accountsの認証元での、ログインと利用者の作成を`ACCOUNTS_SIGN_IN_NOT_ALLOWED`で拒否する。
 * 連携では、開始した本人が退会済みなら`ACCOUNT_CLOSED`で拒否する。
 * 標準の`user.validateUserInfo`に渡す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 * @see ./accounts-linking.worker.test.ts
 */
export const rejectAccountsSignIn: NonNullable<
  NonNullable<BetterAuthOptions["user"]>["validateUserInfo"]
> = async ({ user, source }, ctx) => {
  if (!isAccountsProviderId(source.oauth?.providerId)) return;
  if (source.action !== "link-account") return { error: "ACCOUNTS_SIGN_IN_NOT_ALLOWED" };
  const owner = await ctx.context.adapter.findOne<{ pointsStatus: string }>({
    model: "user",
    where: [{ field: "id", value: String(user.id) }],
    select: ["pointsStatus"],
  });
  if (owner?.pointsStatus === "CLOSED") return { error: "ACCOUNT_CLOSED" };
};

// --------------------------------------------------

/**
 * Accounts連携の認証元のIDかを判定する。
 */
function isAccountsProviderId(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(ACCOUNTS_PROVIDER_ID_PREFIX);
}

/**
 * 要求が使うAccountsの認証元のIDを返す。
 * `/link-social`の`provider`と、callbackの経路の`:id`から読み、Accountsの認証元でなければ`null`を返す。
 * ID Tokenを直接渡す連携は使わないため、`idToken`のある`/link-social`は対象にしない。
 */
function accountsProviderIdOf(ctx: {
  path?: string;
  body?: { provider?: unknown; idToken?: unknown };
  params?: { id?: unknown };
}): string | null {
  const providerId =
    ctx.path === "/link-social" && ctx.body?.idToken === undefined
      ? ctx.body?.provider
      : CALLBACK_PATHS.has(ctx.path)
        ? ctx.params?.id
        : undefined;
  return isAccountsProviderId(providerId) ? providerId : null;
}

/**
 * 接続先の、Generic OAuthの認証元の設定を作る。
 * 認可コードの交換は`private_key_jwt`とDPoPで行う。
 * ID Tokenの署名・`nonce`は標準の処理が、`iss`・`aud`・`exp`・`iat`は交換時にoauth4webapiと標準の処理が確かめる。
 */
function providerConfigOf(
  connection: AccountsConnectionSecret,
  keyEncryptionKey: string,
): GenericOAuthConfig {
  const endpoint = { origin: connection.origin, timeoutMs: ACCOUNTS_REQUEST_TIMEOUT_MS };
  return {
    providerId: providerIdOf(connection.id),
    clientId: connection.clientId,
    discoveryUrl: `${connection.origin}/.well-known/openid-configuration`,
    requireIdTokenVerification: true,
    scopes: ["openid"],
    prompt: "consent",
    disableSignUp: true,
    disableImplicitSignUp: true,
    accountSubject: ({ profile }) => String(profile.sub),
    getToken: async (authorization) =>
      exchangeAccountsAuthorizationCode(
        await openAccountsTokenRequest(
          await loadAccountsKeyEncryptionKey(keyEncryptionKey),
          endpoint,
          connection,
        ),
        authorization,
      ),
    getUserInfo: async ({ idToken }) =>
      idToken === undefined ? null : accountsUserInfoOf(connection.origin, idToken),
  };
}

/**
 * 標準の処理が検証したID Tokenの`sub`から、Better Authへ渡す本人情報を作る。
 * メールは本人識別と通知に使わない値とし、originと`sub`から決定的に作る。
 */
async function accountsUserInfoOf(origin: string, idToken: string): Promise<GenericOAuthUserInfo> {
  const { sub } = JSON.parse(
    new TextDecoder().decode(decodeBase64Url(idToken.split(".")[1] ?? "")),
  ) as { sub: string };
  return { sub, email: await internalEmailOf(origin, sub), emailVerified: false };
}

/**
 * originと`sub`のSHA-256から、`.invalid`ドメインの内部用のメールを作る。
 */
async function internalEmailOf(origin: string, sub: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${origin}\n${sub}`),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.join("")}@accounts.points.invalid`;
}
