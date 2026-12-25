/**
 * 同じブラウザで保持できるPointsアカウントの数。
 * サーバーのmultiSessionの`maximumSessions`と、画面の追加の上限に使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 */
export const MAXIMUM_ACCOUNTS = 10;

/**
 * 認証元から戻った後の失敗を表示する、Pointsの認証エラー画面の経路。
 * サーバーの`onAPIError.errorURL`と、画面のログインの開始の`errorCallbackURL`に使う。
 * Better Authは`?error=`にエラーの値を付けて移す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */
export const AUTH_ERROR_PATH = "/auth/error";

/**
 * Accounts連携の、Better Authの認証元のID（`account.provider_id`）の接頭辞。
 * 接続先IDを続けた`accounts-{connectionId}`を、サーバーの認証元の登録と画面の連携の開始に使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 */
export const ACCOUNTS_PROVIDER_ID_PREFIX = "accounts-";

/**
 * アプリ全体管理者のロール名。
 * Adminプラグインの`user.role`へ保存し、セッションの本人の`role`にも入る。
 * サーバーの権限の判定と、画面の全体管理者向けの導線に使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
export const APP_ADMIN_ROLE = "appAdmin";
