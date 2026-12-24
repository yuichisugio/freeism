import { Button } from "@heroui/react";
import { createFileRoute } from "@tanstack/react-router";
import * as v from "valibot";

import { classifyAuthFailure } from "../../auth/auth-failure.ts";
import { useLogin } from "../../auth/login-modal.tsx";
import { ButtonLink } from "../../components/app-link.tsx";
import { Notice } from "../../components/notice.tsx";
import { CenteredPage } from "../../components/panel.tsx";
import { useMessages } from "../../i18n/language.ts";
import { authMessages } from "../../i18n/messages/auth-messages.ts";
import { searchText } from "../../search-params.ts";

export const Route = createFileRoute("/auth/error")({
  staticData: { frame: "procedure" },
  validateSearch: v.object({ error: searchText }),
  component: AuthErrorScreen,
});

/**
 * 認証元から戻った後の失敗を案内する画面。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
function AuthErrorScreen() {
  const messages = useMessages(authMessages);
  const { error } = Route.useSearch();
  const openLogin = useLogin();
  const kind = classifyAuthFailure(error ?? "");
  return (
    <CenteredPage title={messages.error.title}>
      <Notice status="danger">
        <p>{messages.failures[kind]}</p>
        {error && (
          <p className="text-[13px]">
            {messages.error.code}
            <code>{error}</code>
          </p>
        )}
      </Notice>
      {kind === "banned" ? (
        <ButtonLink fullWidth href="/help">
          {messages.error.contact}
        </ButtonLink>
      ) : (
        <Button fullWidth onPress={() => openLogin({ callbackPath: "/" })}>
          {messages.error.retry}
        </Button>
      )}
      <ButtonLink fullWidth href="/" variant="ghost">
        {messages.error.home}
      </ButtonLink>
    </CenteredPage>
  );
}
