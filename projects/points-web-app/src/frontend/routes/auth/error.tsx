import { Button, buttonVariants } from "@heroui/react";
import { createFileRoute, Link } from "@tanstack/react-router";

import { authErrorKindOf } from "../../auth/auth-error";
import { useOpenLogin } from "../../components/login-dialog";
import { PageLayout } from "../../components/page-layout";
import { formatMessage, useMessages } from "../../i18n/messages";

export const Route = createFileRoute("/auth/error")({
  validateSearch: (search): { error?: string } =>
    typeof search.error === "string" ? { error: search.error } : {},
  component: AuthErrorPage,
});

/**
 * 認証のエラー画面。
 * Better Authの`error`の値を表示言語で説明し、問い合わせ用にコードも表示して、ログインのやり直しを案内する。
 * 外部アプリの設定による認可の失敗とログイン停止では、やり直しても結果が変わらないため、Pointsへのログインのやり直しを案内しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 * @see ../../auth/auth-error.ts
 * @see ./error.test.tsx
 */
function AuthErrorPage() {
  const messages = useMessages();
  const openLogin = useOpenLogin();
  const { error } = Route.useSearch();
  const kind = authErrorKindOf(error);
  return (
    <PageLayout
      title={
        kind === "oauthClient" ? messages.authError.oauthClientTitle : messages.authError.title
      }
      width="centered"
      subtitle={<p className="text-muted">{messages.authError[kind]}</p>}
    >
      {error !== undefined && (
        <p className="text-[13px] wrap-anywhere text-muted">
          {formatMessage(messages.authError.code, { code: error })}
        </p>
      )}
      <div className="flex flex-col gap-2.5">
        {kind !== "oauthClient" && kind !== "banned" && (
          <Button fullWidth size="lg" onPress={() => openLogin("signIn")}>
            {messages.authError.retry}
          </Button>
        )}
        <Link
          to="/"
          className={buttonVariants({ variant: "outline", size: "lg", fullWidth: true })}
        >
          {messages.notFound.backToHome}
        </Link>
      </div>
    </PageLayout>
  );
}
