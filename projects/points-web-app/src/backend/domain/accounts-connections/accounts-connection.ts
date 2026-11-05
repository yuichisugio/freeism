/**
 * 接続先Accountsの状態。
 * 登録待ちから、Client Credentialsの取得に成功したときだけ`ACTIVE`にし、取り下げた`WITHDRAWN`は終端とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 */
export const ACCOUNTS_CONNECTION_STATUSES = [
  "PENDING_CLIENT_REGISTRATION",
  "ACTIVE",
  "WITHDRAWN",
] as const;

export type AccountsConnectionStatus = (typeof ACCOUNTS_CONNECTION_STATUSES)[number];

/**
 * 表示名の文字数（コードポイント）の上限。
 * 表示名は、前後の空白を除いた1〜100文字とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 */
export const ACCOUNTS_CONNECTION_DISPLAY_NAME_MAX_LENGTH = 100;

/**
 * Client IDの文字数（コードポイント）の上限。
 * Client IDは、前後の空白を除いた1〜255文字とする。
 */
export const ACCOUNTS_CLIENT_ID_MAX_LENGTH = 255;

/**
 * Accountsへ登録するPointsアプリの推奨の名前（`registration.applicationName`）。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 */
export const ACCOUNTS_APPLICATION_NAME = "Freeism Points";

/**
 * Accounts連携の、Better Authの認証元のID（`account.provider_id`）の接頭辞。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 */
export const ACCOUNTS_PROVIDER_ID_PREFIX = "accounts-";

/**
 * 接続先の、Better Authの認証元のID（`account.provider_id`）を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 * @see ./accounts-connection.test.ts
 */
export function providerIdOf(connectionId: string): string {
  return `${ACCOUNTS_PROVIDER_ID_PREFIX}${connectionId}`;
}

/**
 * Accounts連携の認証元のIDから、接続先IDを返す。
 * @see ./accounts-connection.test.ts
 */
export function connectionIdOf(providerId: string): string {
  return providerId.slice(ACCOUNTS_PROVIDER_ID_PREFIX.length);
}

/**
 * 接続先ごとの連携完了URL（`registration.redirectUri`）を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 */
export function redirectUriOf(appOrigin: string, connectionId: string): string {
  return `${appOrigin}/api/auth/callback/${providerIdOf(connectionId)}`;
}
