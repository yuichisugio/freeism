/**
 * 画面とサーバーで同じ値を使う、認証の定数。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */

/** ログインに使う認証元。 */
export const LOGIN_PROVIDER_IDS = ["google", "github"] as const;

/** Points連携の`providerId`の接頭辞。接続先のIDを続けて`points-{id}`とする。 */
export const POINTS_PROVIDER_ID_PREFIX = "points-";

/** Accounts連携の`providerId`。 */
export const ACCOUNTS_PROVIDER_ID = "accounts";

/** Marketsの管理者のロール。 */
export const APP_ADMIN_ROLE = "appAdmin";

/** 管理者ではない利用者のロール。 */
export const USER_ROLE = "user";

/** 同じブラウザで同時にログインできるアカウントの上限。 */
export const MAXIMUM_SESSIONS = 10;

/** 認証元から戻った後の失敗を、`error`のクエリで受け取る画面。 */
export const AUTH_ERROR_PATH = "/auth/error";

/** 初回登録と退会で保存する表示名。 */
export const PROVISIONAL_USER_NAME = "仮ユーザー";
