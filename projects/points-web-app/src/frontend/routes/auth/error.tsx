import { Button } from "@heroui/react";
import { createFileRoute, Link } from "@tanstack/react-router";

import { useOpenLogin } from "../../components/login-dialog";
import { PageLayout } from "../../components/page-layout";
import { formatMessage, type Messages, useMessages } from "../../i18n/messages";

export const Route = createFileRoute("/auth/error")({
  validateSearch: (search): { error?: string } =>
    typeof search.error === "string" ? { error: search.error } : {},
  component: AuthErrorPage,
});

/**
 * `error`の値ごとに案内する種類。
 */
type AuthErrorKind = keyof Pick<
  Messages["authError"],
  "denied" | "restart" | "communication" | "linkedToOtherUser" | "oauthClient" | "banned"
>;

/**
 * Better Authが認証元から戻った後の失敗を移す`onAPIError.errorURL`の`error`の値と、案内の種類。
 * 同意の拒否・手続きのやり直し・通信の失敗・別の本人への連携・外部アプリの設定による認可の失敗・ログイン停止を区別し、ほかは認証の失敗とする。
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
 * 認証のエラー画面。
 * Better Authの`error`の値を表示言語で説明し、問い合わせ用にコードも表示して、ログインのやり直しを案内する。
 * 外部アプリの設定による認可の失敗とログイン停止では、やり直しても結果が変わらないため、Pointsへのログインのやり直しを案内しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 * @see ./error.test.tsx
 */
function AuthErrorPage() {
  const messages = useMessages();
  const openLogin = useOpenLogin();
  const { error } = Route.useSearch();
  const kind = (error === undefined ? undefined : AUTH_ERROR_KINDS.get(error)) ?? "unknown";
  return (
    <PageLayout
      title={
        kind === "oauthClient" ? messages.authError.oauthClientTitle : messages.authError.title
      }
    >
      <p className="mt-2">{messages.authError[kind]}</p>
      {error !== undefined && (
        <p className="mt-2 text-sm">{formatMessage(messages.authError.code, { code: error })}</p>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-4">
        {kind !== "oauthClient" && kind !== "banned" && (
          <Button onPress={() => openLogin("signIn")}>{messages.authError.retry}</Button>
        )}
        <Link to="/" className="underline">
          {messages.notFound.backToHome}
        </Link>
      </div>
    </PageLayout>
  );
}
