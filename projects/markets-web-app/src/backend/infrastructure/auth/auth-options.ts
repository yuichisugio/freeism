import { i18n } from "@better-auth/i18n";
import { en, ja } from "@better-auth/i18n/locales";
import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { admin } from "better-auth/plugins/admin";
import { multiSession } from "better-auth/plugins/multi-session";
import { oAuthProxy } from "better-auth/plugins/oauth-proxy";
import { nanoid } from "nanoid";

import {
  ACCOUNTS_PROVIDER_ID,
  APP_ADMIN_ROLE,
  AUTH_ERROR_PATH,
  LOGIN_PROVIDER_IDS,
  MAXIMUM_SESSIONS,
  POINTS_PROVIDER_ID_PREFIX,
  PROVISIONAL_USER_NAME,
} from "../../../shared/contracts/auth.ts";
import { createAuthLogger } from "../observability/logger.ts";
import { accessControl, roles } from "./access-control.ts";
import { linkProviders } from "./link-providers.ts";
import type { OAuthClientEnv } from "./oauth-client-config.ts";

/**
 * 認証の設定に使う変数とsecret。
 * `PREVIEW_WORKERS_SUBDOMAIN`は、stagingとPRプレビューだけにある。
 */
export type AuthEnv = Pick<
  Env,
  | "APP_ENV"
  | "APP_ORIGIN"
  | "OAUTH_PROXY_PRODUCTION_URL"
  | "BETTER_AUTH_SECRETS"
  | "GOOGLE_CLIENT_ID"
  | "GOOGLE_CLIENT_SECRET"
  | "GITHUB_CLIENT_ID"
  | "GITHUB_CLIENT_SECRET"
> &
  OAuthClientEnv & { PREVIEW_WORKERS_SUBDOMAIN?: string };

/**
 * Better Authの設定を組み立てる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#better-auth共通設定
 */
export function createAuthOptions(env: AuthEnv) {
  return {
    baseURL: env.APP_ORIGIN,
    trustedOrigins: listTrustedOrigins(env),
    secrets: parseVersionedSecrets(env.BETTER_AUTH_SECRETS),
    // Markets独自APIに置き換えた経路と、Pointsのトークンをブラウザへ返す経路を止める。
    disabledPaths: ["/update-user", "/get-access-token", "/refresh-token"],
    session: { expiresIn: 604800, updateAge: 86400, freshAge: 0 },
    rateLimit: { enabled: true, storage: "database" },
    // 想定外の例外は、標準のログへ出さずに、共通のエラー処理へ渡す。
    onAPIError: { errorURL: AUTH_ERROR_PATH, throw: true },
    logger: createAuthLogger(env.APP_ENV),
    advanced: {
      cookiePrefix: "markets",
      disableCSRFCheck: false,
      disableOriginCheck: false,
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      database: { generateId: () => nanoid() },
    },
    user: {
      deleteUser: { enabled: false },
      additionalFields: {
        profileStatus: { type: ["ACTIVE", "CLOSED"], defaultValue: "ACTIVE", input: false },
        // 型を`json`にするとBetter AuthとDrizzleが二重に文字列へ変換するため、文字列で持つ。
        externalAccounts: { type: "string", defaultValue: "[]", input: false },
      },
    },
    account: {
      storeStateStrategy: "database",
      storeAccountCookie: false,
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        disableImplicitLinking: true,
        trustedProviders: [...LOGIN_PROVIDER_IDS],
        allowDifferentEmails: true,
        updateUserInfoOnLink: false,
      },
      additionalFields: {
        verifiedAccounts: { type: "string", required: false, input: false, returned: false },
      },
    },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        prompt: "select_account",
        overrideUserInfoOnSignIn: false,
        mapProfileToUser: createProvisionalUser,
      },
      github: {
        clientId: env.GITHUB_CLIENT_ID,
        clientSecret: env.GITHUB_CLIENT_SECRET,
        prompt: "select_account",
        overrideUserInfoOnSignIn: false,
        mapProfileToUser: createProvisionalUser,
      },
    },
    databaseHooks: {
      account: {
        create: { before: async (account) => ({ data: discardUnstoredFields(account) }) },
        update: { before: async (account) => ({ data: discardUnstoredFields(account) }) },
        delete: { before: async (account) => rejectAccountDeletion(account) },
      },
    },
    hooks: { before: rejectClosedAccount },
    plugins: [
      admin({ ac: accessControl, roles, adminRoles: [APP_ADMIN_ROLE], adminUserIds: [] }),
      multiSession({ maximumSessions: MAXIMUM_SESSIONS }),
      linkProviders(env),
      // 本番とローカルでは2つが同じ値になり、Proxyを通らない。
      // `currentURL`を省くと要求のURLと比べるため、本番へ`http:`で届いた要求がProxyを通り、stateのCookieの照合が外れる。
      oAuthProxy({ productionURL: env.OAUTH_PROXY_PRODUCTION_URL, currentURL: env.APP_ORIGIN }),
      i18n({ translations: { en, ja } }),
      marketsIndexes,
    ],
  } satisfies BetterAuthOptions;
}

// --------------------------------------------------

/**
 * 標準のテーブルへ加える、Markets独自の一意制約と索引。
 * `auth generate`が、Drizzleのスキーマへ出力する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
const marketsIndexes = {
  id: "markets-indexes",
  schema: {
    account: {
      fields: {},
      indexes: [
        {
          name: "account_provider_identity_uidx",
          fields: ["providerId", "accountId"],
          unique: true,
        },
      ],
    },
    session: {
      fields: {},
      indexes: [{ name: "session_expires_at_idx", fields: ["expiresAt"] }],
    },
    verification: {
      fields: {},
      indexes: [{ name: "verification_expires_at_idx", fields: ["expiresAt"] }],
    },
  },
} satisfies BetterAuthPlugin;

/**
 * 認証要求の戻り先として許可するoriginを並べる。
 * stagingとPRプレビューは、stagingのcallbackを共有するため、互いのoriginを許可する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#cookiecsrforigin
 */
function listTrustedOrigins(env: AuthEnv): string[] {
  const origins = [env.APP_ORIGIN, env.OAUTH_PROXY_PRODUCTION_URL];
  if (env.PREVIEW_WORKERS_SUBDOMAIN) {
    origins.push(
      `https://markets-pr-*-markets-worker-staging.${env.PREVIEW_WORKERS_SUBDOMAIN}.workers.dev`,
    );
  }
  return origins;
}

/**
 * `<version>:<secret>`のカンマ区切りを、Better Authの`secrets`へ変換する。
 * 版の重複や空の鍵は、Better Authが起動時に拒否する。
 */
function parseVersionedSecrets(value: string) {
  return value.split(",").map((entry) => {
    const [version, ...secret] = entry.trim().split(":");
    return { version: Number(version), value: secret.join(":") };
  });
}

/**
 * 認証元の本人情報の代わりに、初回登録で保存する仮の情報を作る。
 * メールは必須の属性を満たすためだけのランダムな値とし、本人識別と通知には使わない。
 */
function createProvisionalUser() {
  return {
    name: PROVISIONAL_USER_NAME,
    email: `${crypto.randomUUID()}@users.invalid`,
    emailVerified: false,
    image: undefined,
  };
}

/**
 * 認証元から受け取った値のうち、`account`へ保存しないものを`NULL`にする。
 * トークンとscopeは、Points連携の行だけに保存する。
 * 標準のトークンの更新は`providerId`を渡さず、保存済みのトークンがあるPoints連携だけで起きるため、Points連携として扱う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#account
 */
function discardUnstoredFields({ providerId }: { providerId?: string }) {
  const neverStored = { idToken: null, refreshTokenExpiresAt: null };
  if (providerId === undefined || providerId.startsWith(POINTS_PROVIDER_ID_PREFIX)) {
    return neverStored;
  }
  return {
    ...neverStored,
    accessToken: null,
    refreshToken: null,
    accessTokenExpiresAt: null,
    scope: null,
  };
}

/**
 * Google・GitHub・Points連携の行の削除を拒否する。
 * 退会後の再開と、入札・精算の支払名義が、これらの行を参照するためである。
 */
function rejectAccountDeletion({ providerId }: { providerId: string }): void {
  if (providerId === ACCOUNTS_PROVIDER_ID) return;
  throw new APIError("FORBIDDEN", {
    code: "ACCOUNT_DELETION_FORBIDDEN",
    message: "This account cannot be unlinked",
  });
}

/**
 * 退会済みの本人による、認証元の連携と解除、管理者の操作を拒否する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開
 */
const rejectClosedAccount = createAuthMiddleware(async (ctx) => {
  const isRejected =
    ["/link-social", "/unlink-account"].includes(ctx.path) || ctx.path.startsWith("/admin/");
  if (!isRejected) return;
  const session = await getSessionFromCtx<{ profileStatus: string }>(ctx);
  if (session?.user.profileStatus === "CLOSED") {
    throw new APIError("FORBIDDEN", { code: "ACCOUNT_CLOSED", message: "Account is closed" });
  }
});
