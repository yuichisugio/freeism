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
