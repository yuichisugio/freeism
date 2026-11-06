import { i18n } from "@better-auth/i18n";
import { en, ja } from "@better-auth/i18n/locales";
import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { generateRandomString } from "better-auth/crypto";
import { admin } from "better-auth/plugins/admin";
import { multiSession } from "better-auth/plugins/multi-session";
import { oAuthProxy } from "better-auth/plugins/oauth-proxy";
import { organization } from "better-auth/plugins/organization";
import { nanoid } from "nanoid";

import { AUTH_ERROR_PATH, MAXIMUM_ACCOUNTS } from "../../../shared/contracts/auth";
import {
  OAUTH_CLIENT_ADMIN_ROLE,
  OAUTH_CLIENT_LIMIT_PER_USER,
} from "../../domain/oauth-clients/oauth-client";
import {
  APP_ADMIN_ROLE,
  isOperableUser,
  type UserAvailability,
} from "../../domain/users/app-admin";
import { INITIAL_PROFILE } from "../../domain/users/points-user";
import type { AccountsConnectionRepository } from "../../usecases/ports/accounts-connection-repository";
import type { NotificationRepository } from "../../usecases/ports/notification-repository";
import type { OAuthClientRepository } from "../../usecases/ports/oauth-client-repository";
import { structuredLogWriter } from "../observability/structured-log-writer";
import { adminAccess, organizationAccess } from "./access-control";
import { accountsLinking, rejectAccountsSignIn } from "./accounts-linking";
import { appAdminGuards } from "./app-admin-guards";
import {
  createOAuthProviderPlugins,
  OAUTH_PROVIDER_DISABLED_PATHS,
} from "./oauth-provider-options";

/**
 * 認証設定の組み立てに使う環境の値。
 */
export type AuthConfig = Pick<
  Env,
  | "APP_ENV"
  | "APP_ORIGIN"
  | "BETTER_AUTH_SECRETS"
  | "GOOGLE_CLIENT_ID"
  | "GOOGLE_CLIENT_SECRET"
  | "GITHUB_CLIENT_ID"
  | "GITHUB_CLIENT_SECRET"
  | "OAUTH_PROXY_PRODUCTION_URL"
  | "PREVIEW_WORKERS_SUBDOMAIN"
  | "ACCOUNTS_KEY_ENCRYPTION_KEY"
>;

/**
 * 認証設定が要求ごとに読む保存先。
 * `accountsConnections`は、Accounts連携の要求で利用可能な接続先を読む。
 * `notifications`は、全体管理者の付与・解除を変更された本人へ通知する。
 * `oauthClients`は、OAuthクライアントの管理者の追加先の管理件数を数える。
 */
export interface AuthDependencies {
  accountsConnections: Pick<AccountsConnectionRepository, "findActiveSecret">;
  notifications: Pick<NotificationRepository, "saveAdminRoleChange">;
  oauthClients: Pick<OAuthClientRepository, "countManagedClients">;
}

/**
 * ログインに使う認証元。
 * Accounts連携のAccountとは別に、本人との対応を永久に保持する。
 */
const LOGIN_PROVIDER_IDS = ["google", "github"] as const;

type LoginProviderId = (typeof LOGIN_PROVIDER_IDS)[number];

/**
 * 認証元から受け取ったトークンと期限、パスワードを保存しないための値。
 */
const UNSTORED_CREDENTIALS = {
  accessToken: null,
  refreshToken: null,
  idToken: null,
  accessTokenExpiresAt: null,
  refreshTokenExpiresAt: null,
  password: null,
};

/**
 * `BETTER_AUTH_SECRETS`の`<version>:<secret>`のカンマ区切りを、Better Authの`secrets`へ変換する。
 * 先頭を現在の鍵とし、残りは復号だけに使う鍵として順序を保つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#better-auth共通設定
 * @see ./auth-options.test.ts
 */
export function parseBetterAuthSecrets(value: string): NonNullable<BetterAuthOptions["secrets"]> {
  if (value.length === 0) {
    throw new Error("BETTER_AUTH_SECRETS must contain at least one versioned secret");
  }

  const versions = new Set<number>();
  return value.split(",").map((entry) => {
    const separator = entry.indexOf(":");
    const rawVersion = separator === -1 ? "" : entry.slice(0, separator);
    const secret = separator === -1 ? "" : entry.slice(separator + 1);

    if (!/^[1-9]\d*$/.test(rawVersion) || secret.length < 32) {
      throw new Error(
        "BETTER_AUTH_SECRETS must use version:secret entries with 32+ character secrets",
      );
    }

    const version = Number(rawVersion);
    if (!Number.isSafeInteger(version) || versions.has(version)) {
      throw new Error("BETTER_AUTH_SECRETS must use unique safe-integer versions");
    }
    versions.add(version);

    return { value: secret, version };
  });
}

/**
 * Better Authの設定を組み立てる。
 * 実行時の認証インスタンスと、スキーマ生成用の`auth-cli.ts`で同じ設定を使う。
 * DBの接続先は、実行時に呼び出し元が加える。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 * @see ./auth-i18n.worker.test.ts
 */
export function createAuthOptions(
  config: AuthConfig,
  { accountsConnections, notifications, oauthClients }: AuthDependencies,
) {
  const organizationPlugin = organization({
    ac: organizationAccess.ac,
    roles: organizationAccess.roles,
    membershipLimit: 20,
    organizationHooks: {
      // フックに渡るUserは、Pointsの追加列とAdminプラグインの列を含む全列を持つ。
      beforeAddMember: async ({ user, member }) => {
        rejectUnavailableAdminTarget({ pointsStatus: user.pointsStatus, banned: user.banned });
        if (member.role === OAUTH_CLIENT_ADMIN_ROLE) {
          await rejectOAuthClientLimit(oauthClients, user.id);
        }
      },
    },
  });
  // `disabledPaths`は経路の完全一致で照合するため、Organizationの経路を持つ標準のAPIを集める。
  const organizationPaths = Object.values(organizationPlugin.endpoints).flatMap((endpoint) =>
    endpoint.path ? [endpoint.path] : [],
  );
  const previewOrigins = config.PREVIEW_WORKERS_SUBDOMAIN
    ? [`https://points-pr-*-points-worker-staging.${config.PREVIEW_WORKERS_SUBDOMAIN}.workers.dev`]
    : [];
  const secrets = parseBetterAuthSecrets(config.BETTER_AUTH_SECRETS);
  // `parseBetterAuthSecrets`は1件以上を返し、先頭が現在の鍵になる。
  const currentSecret = secrets[0]!.value;

  return {
    baseURL: config.APP_ORIGIN,
    trustedOrigins: [config.APP_ORIGIN, ...previewOrigins],
    secrets,
    disabledPaths: ["/update-user", ...organizationPaths, ...OAUTH_PROVIDER_DISABLED_PATHS],
    session: {
      expiresIn: 604800,
      updateAge: 86400,
      freshAge: 0,
    },
    rateLimit: {
      enabled: true,
      storage: "database",
    },
    // 認証元から戻った後の失敗は、Pointsの画面で`error`の値を表示言語で説明する。
    onAPIError: { errorURL: AUTH_ERROR_PATH },
    advanced: {
      cookiePrefix: "points",
      disableCSRFCheck: false,
      disableOriginCheck: false,
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      database: { generateId: ({ model }) => (model === "user" ? nanoid() : generateStandardId()) },
    },
    user: {
      deleteUser: { enabled: false },
      validateUserInfo: rejectAccountsSignIn,
      additionalFields: {
        pointsStatus: {
          type: ["ACTIVE", "CLOSED"],
          required: true,
          defaultValue: "ACTIVE",
          input: false,
          returned: false,
        },
        description: {
          type: "string",
          required: true,
          defaultValue: "",
          input: false,
          returned: false,
        },
        isProfilePublic: privateByDefaultField(),
        isBasicInfoPublic: privateByDefaultField(),
        isPointListPublic: privateByDefaultField(),
        isPointPackagesPublic: privateByDefaultField(),
        isConnectionsPublic: privateByDefaultField(),
        isHistoryPublic: privateByDefaultField(),
      },
    },
    account: {
      storeStateStrategy: "database",
      storeAccountCookie: false,
      accountLinking: {
        enabled: true,
        disableImplicitLinking: true,
        trustedProviders: [...LOGIN_PROVIDER_IDS],
        allowDifferentEmails: true,
        updateUserInfoOnLink: false,
      },
      additionalFields: {
        externalAccountsJson: { type: "json", required: false, input: false, returned: false },
        externalAccountsFetchedAt: {
          type: "date",
          required: false,
          input: false,
          returned: false,
        },
      },
    },
    socialProviders: {
      google: {
        clientId: config.GOOGLE_CLIENT_ID,
        clientSecret: config.GOOGLE_CLIENT_SECRET,
        prompt: "select_account",
        overrideUserInfoOnSignIn: false,
        mapProfileToUser: (profile) => toInitialUser(currentSecret, "google", profile.sub),
      },
      github: {
        clientId: config.GITHUB_CLIENT_ID,
        clientSecret: config.GITHUB_CLIENT_SECRET,
        prompt: "select_account",
        overrideUserInfoOnSignIn: false,
        mapProfileToUser: (profile) => toInitialUser(currentSecret, "github", String(profile.id)),
      },
    },
    databaseHooks: {
      account: {
        create: { before: async () => ({ data: UNSTORED_CREDENTIALS }) },
        update: { before: async () => ({ data: UNSTORED_CREDENTIALS }) },
        delete: {
          before: async (account) => {
            if (LOGIN_PROVIDER_IDS.some((providerId) => providerId === account.providerId)) {
              throw new APIError("FORBIDDEN", {
                code: "LOGIN_ACCOUNT_DELETION_FORBIDDEN",
                message: "Login accounts cannot be removed",
              });
            }
          },
        },
      },
    },
    hooks: { before: rejectClosedAccount },
    plugins: [
      admin({
        ac: adminAccess.ac,
        roles: adminAccess.roles,
        adminRoles: [APP_ADMIN_ROLE],
        adminUserIds: [],
      }),
      organizationPlugin,
      multiSession({ maximumSessions: MAXIMUM_ACCOUNTS }),
      accountsLinking({
        environment: config.APP_ENV,
        keyEncryptionKey: config.ACCOUNTS_KEY_ENCRYPTION_KEY,
        connections: accountsConnections,
        logWriter: structuredLogWriter,
      }),
      // stagingとPRプレビューは、stagingのcallbackを共有する。
      // 本番とローカルは自身のcallbackで受けるため、何もしない。
      oAuthProxy({ productionURL: config.OAUTH_PROXY_PRODUCTION_URL }),
      appAdminGuards({
        environment: config.APP_ENV,
        logWriter: structuredLogWriter,
        notifications,
      }),
      ...createOAuthProviderPlugins(config.APP_ORIGIN),
      // Points画面が送る`Accept-Language`の`ja`・`en`で、エラーコードを保ったままメッセージを翻訳する。
      i18n({ translations: { en, ja } }),
      pointsIndexes,
    ],
  } satisfies BetterAuthOptions;
}

// --------------------------------------------------

/**
 * 標準のテーブルへ、Pointsの独自の一意索引と一意制約を加える。
 * Better Authは必須でない列を含む一意索引を受け付けないため、`oauth_client.reference_id`は列の`unique`で一意にする。
 * `auth generate`がDrizzleのスキーマへ索引と一意制約を出力する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
const pointsIndexes = {
  id: "points-indexes",
  schema: {
    oauthClient: {
      fields: {
        referenceId: { type: "string", required: false, unique: true },
      },
    },
    account: {
      fields: {},
      indexes: [
        {
          name: "account_provider_account_uidx",
          fields: ["providerId", "accountId"],
          unique: true,
        },
      ],
    },
    member: {
      fields: {},
      indexes: [
        {
          name: "member_organization_user_uidx",
          fields: ["organizationId", "userId"],
          unique: true,
        },
      ],
    },
  },
} satisfies BetterAuthPlugin;

/**
 * 退会済みの本人には、再開に必要な認証の経路だけを許し、ほかは`403 ACCOUNT_CLOSED`で拒否する。
 * 利用状態は`returned: false`でセッションに含まれないため、Userから読む。
 * この確認では延長しない。
 * 前処理で延長すると、本体の応答のヘッダーで`Set-Cookie`が消え、D1の期限だけが延びるため、延長は経路の本体に任せる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会ボタン
 * @see ./session-refresh.worker.test.ts
 */
const rejectClosedAccount = createAuthMiddleware(async (ctx) => {
  if (isAllowedForClosedAccount(ctx.path)) return;
  const session = await getSessionFromCtx(ctx, { disableRefresh: true });
  if (!session) return;
  const user = await ctx.context.adapter.findOne<{ pointsStatus: string }>({
    model: "user",
    where: [{ field: "id", value: session.user.id }],
    select: ["pointsStatus"],
  });
  if (user?.pointsStatus === "CLOSED") {
    throw new APIError("FORBIDDEN", { code: "ACCOUNT_CLOSED", message: "Account is closed" });
  }
});

/**
 * 退会済みの本人にも許す経路かを判定する。
 * セッションの確認・ログアウト・アカウントの切替と、ログインの開始・callbackを許す。
 */
function isAllowedForClosedAccount(path: string): boolean {
  return (
    path === "/get-session" ||
    path === "/sign-out" ||
    path === "/sign-in/social" ||
    path.startsWith("/callback/") ||
    path.startsWith("/multi-session/")
  );
}

/**
 * 管理者の追加先が操作できる利用者（Pointsの状態が`ACTIVE`で、ログイン停止中ではない）でなければ、`409 ADMIN_TARGET_UNAVAILABLE`で拒否する。
 * 標準の`addMember`は、利用者の存在・既存の所属・人数の上限を、このフックより先に判定する。
 * このため、既に管理者の利用者の扱いは、`addMember`を呼ぶ前にPointsのサーバーで決める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
function rejectUnavailableAdminTarget(user: UserAvailability): void {
  if (!isOperableUser(user)) {
    throw new APIError("CONFLICT", {
      code: "ADMIN_TARGET_UNAVAILABLE",
      message: "The user cannot be added as an administrator",
    });
  }
}

/**
 * OAuthクライアントの管理者の追加先が、既に5件のクライアントを管理していれば、`409 OAUTH_CLIENT_LIMIT_REACHED`で拒否する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
async function rejectOAuthClientLimit(
  oauthClients: AuthDependencies["oauthClients"],
  userId: string,
): Promise<void> {
  if ((await oauthClients.countManagedClients(userId, Date.now())) >= OAUTH_CLIENT_LIMIT_PER_USER) {
    throw new APIError("CONFLICT", {
      code: "OAUTH_CLIENT_LIMIT_REACHED",
      message: "The user already manages the maximum number of OAuth clients",
    });
  }
}

/**
 * 認証元の本人情報を引き継がず、初回登録で保存する本人の情報を返す。
 * 実メールの代わりに、本人識別と通知に使わない代用メールを入れる。
 */
async function toInitialUser(secret: string, providerId: LoginProviderId, accountId: string) {
  return {
    name: INITIAL_PROFILE.name,
    email: await createSubstituteEmail(secret, providerId, accountId),
    image: undefined,
    emailVerified: false,
  };
}

/**
 * 認証元の種類と不変のアカウントIDから、`.invalid`ドメインの代用メールを作る。
 * 現在の鍵からHKDFで導いた代用メール専用の鍵で、HMAC-SHA256を求める。
 * 同じ鍵と認証元アカウントでは同じ値になり、鍵を知らなければアカウントIDへ戻せない。
 * 初回登録で保存した値は、鍵を更新しても変えない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 * @see ./auth-options.test.ts
 */
async function createSubstituteEmail(
  secret: string,
  providerId: LoginProviderId,
  accountId: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const secretKey = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, [
    "deriveKey",
  ]);
  const emailKey = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(),
      info: encoder.encode("points-substitute-email"),
    },
    secretKey,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    emailKey,
    encoder.encode(`${providerId}:${accountId}`),
  );
  const hex = Array.from(new Uint8Array(mac), (byte) => byte.toString(16).padStart(2, "0"));
  return `${hex.join("")}@users.points.invalid`;
}

/**
 * User以外の標準モデルのIDを、Better Auth標準と同じ英数字32文字で作る。
 * Better Authは標準の生成関数を公開していないため、同じ規則を`better-auth/crypto`で作る。
 * 標準の処理を通さずにOrganization・`member`の行を入れるときにも使う。
 */
export function generateStandardId(): string {
  return generateRandomString(32, "a-z", "A-Z", "0-9");
}

/**
 * 初期値を非公開とする、プロフィールの公開設定の追加列。
 */
function privateByDefaultField() {
  return {
    type: "boolean",
    required: true,
    defaultValue: false,
    input: false,
    returned: false,
  } as const;
}
