import { Alert } from "@heroui/react";
import { createFileRoute } from "@tanstack/react-router";

import { PendingPage } from "../../components/pending-page";
import { useMessages } from "../../i18n/messages";

export const Route = createFileRoute("/settings/")({
  // 初回登録の後は`welcome=1`で開き、プロフィールの設定とAccounts連携を案内する。
  validateSearch: (search): { welcome?: 1 } => (search.welcome === 1 ? { welcome: 1 } : {}),
  component: SettingsPage,
});

/**
 * 本人の設定の画面。
 * 初回登録の後に開く画面`NEW_USER_CALLBACK_URL`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 */
function SettingsPage() {
  const messages = useMessages();
  const { welcome } = Route.useSearch();
  return (
    <PendingPage title={messages.pageTitles.settings}>
      {welcome === 1 && (
        <Alert status="success" className="mt-4">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{messages.welcome.title}</Alert.Title>
            <Alert.Description>{messages.welcome.description}</Alert.Description>
          </Alert.Content>
        </Alert>
      )}
    </PendingPage>
  );
}
