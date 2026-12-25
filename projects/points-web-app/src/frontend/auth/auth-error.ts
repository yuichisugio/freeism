import type { Messages } from "../i18n/messages";

/**
 * 認証元から戻った後の失敗の`error`の値ごとに案内する種類。
 * 表にない値は`unknown`（認証の失敗）とする。
 */
export type AuthErrorKind = keyof Pick<
  Messages["authError"],
  | "denied"
  | "restart"
  | "communication"
  | "linkedToOtherUser"
  | "oauthClient"
  | "banned"
  | "unknown"
>;

/**
 * Better Authが認証元から戻った後の失敗に付ける`error`の値と、案内の種類。
 * 同意の拒否・手続きのやり直し・通信の失敗・別の本人への連携・外部アプリの設定による認可の失敗・ログイン停止を区別する。
 * `Map`で引き、`constructor`などの`Object`の既定のキーを案内の種類と取り違えない。
 */
const AUTH_ERROR_KINDS = new Map<string, AuthErrorKind>([
  ["access_denied", "denied"],
  ["state_not_found", "restart"],
  ["state_mismatch", "restart"],
  ["please_restart_the_process", "restart"],
  ["invalid_callback_request", "restart"],
  ["no_code", "restart"],
  ["no_callback_url", "restart"],
  // stagingとPRプレビューのOAuth Proxyの、期限切れと認証元の食い違い。
  ["payload_expired", "restart"],
  ["provider_mismatch", "restart"],
  ["unable_to_get_user_info", "communication"],
  ["invalid_code", "communication"],
  ["internal_server_error", "communication"],
  ["account_already_linked_to_different_user", "linkedToOtherUser"],
  // 外部アプリからのOAuthの認可の失敗も、標準の`onAPIError.errorURL`へ移る。
  ["invalid_client", "oauthClient"],
  ["client_disabled", "oauthClient"],
  ["invalid_redirect", "oauthClient"],
  ["unauthorized_client", "oauthClient"],
  ["unsupported_response_type", "oauthClient"],
  // 管理者によるログイン停止。標準のAdminプラグインのエラーコードのまま移る。
  ["BANNED_USER", "banned"],
]);

/**
 * 認証元から戻った後の失敗の`error`の値から、案内の種類を返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 * @see ../routes/auth/error.test.tsx
 */
export function authErrorKindOf(error: string | undefined): AuthErrorKind {
  return (error === undefined ? undefined : AUTH_ERROR_KINDS.get(error)) ?? "unknown";
}
