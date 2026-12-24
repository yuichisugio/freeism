import { Alert, Button, Spinner } from "@heroui/react";
import type { ReactNode } from "react";

import { type SessionUser, useSessionUser } from "../auth/session-user";
import { useMessages } from "../i18n/messages";
import { useOpenLogin } from "./login-dialog";
import { PageLayout } from "./page-layout";

/**
 * ログインが要る画面の本文。
 * 未ログインでは、画面の見出しとログインの案内を表示し、ログイン後はこの画面へ戻る。
 * ログイン中は、本人を渡して本文を描く。
 */
export function SignInGate({
  title,
  children,
}: Readonly<{ title: string; children: (user: SessionUser) => ReactNode }>) {
  const messages = useMessages();
  const openLogin = useOpenLogin();
  const user = useSessionUser();
  if (user === undefined)
    return <Spinner className="m-4" aria-label={messages.loadState.loading} />;
  if (user !== null) return children(user);
  return (
    <PageLayout title={title} width="reading">
      <div className="flex flex-col items-start gap-4">
        <Alert status="warning">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{messages.login.required}</Alert.Title>
          </Alert.Content>
        </Alert>
        <Button onPress={() => openLogin("signIn")}>{messages.header.login}</Button>
      </div>
    </PageLayout>
  );
}
