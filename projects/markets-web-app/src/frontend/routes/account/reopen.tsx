import { Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Navigate } from "@tanstack/react-router";

import type { AccountStatus } from "../../../shared/contracts/users.ts";
import { useAccountActions } from "../../auth/account-actions.tsx";
import { useAccounts } from "../../auth/accounts.ts";
import { authClient, callAuth } from "../../auth/auth-client.ts";
import { useViewerUser } from "../../auth/viewer.tsx";
import { ButtonLink } from "../../components/app-link.tsx";
import { FailureNotice } from "../../components/failure-notice.tsx";
import { CenteredPage, Panel, Section } from "../../components/panel.tsx";
import { Loading } from "../../components/query-result.tsx";
import { BulletList } from "../../components/settings/bullet-list.tsx";
import { useMessages } from "../../i18n/language.ts";
import { settingsMessages } from "../../i18n/messages/settings-messages.ts";
import { useApiMutation } from "../../query/api-mutation.ts";

export const Route = createFileRoute("/account/reopen")({
  staticData: { access: "user", frame: "procedure" },
  component: ReopenScreen,
});

/**
 * 退会済みのアカウントの再開。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開
 */
function ReopenScreen() {
  const messages = useMessages(settingsMessages).reopening;
  const viewer = useViewerUser();
  const { data: accounts } = useAccounts();
  const { logOut, isPending: isLoggingOut } = useAccountActions();
  const reopening = useApiMutation<void, AccountStatus>(() => ({
    method: "POST",
    path: "/me/reopening",
    body: {},
  }));
  const currentAccount = accounts?.find(({ isCurrent }) => isCurrent);
  // APIの拒否で移ってきたときは、画面の持つ状態が退会の前のままのことがあるため、確かめ直す。
  const session = useQuery({
    queryKey: ["auth", "session"],
    queryFn: () => callAuth(authClient.getSession()),
    enabled: !viewer.isClosed && !reopening.isSuccess,
    gcTime: 0,
  });

  if (!viewer.isClosed) {
    const isOpen = reopening.isSuccess || session.data?.user.profileStatus === "ACTIVE";
    if (isOpen) return <Navigate replace to="/settings" />;
    if (session.isPending) return <Loading />;
  }
  return (
    <CenteredPage description={messages.description} title={messages.title}>
      <Section title={messages.keptTitle}>
        <Panel>
          <BulletList items={messages.kept} />
        </Panel>
      </Section>
      <Section title={messages.registerTitle}>
        <Panel>
          <BulletList items={messages.register} />
        </Panel>
      </Section>
      {reopening.error && <FailureNotice error={reopening.error} />}
      <div className="grid gap-2">
        <Button
          fullWidth
          // 再開した後は、取り直したセッションで画面が移るまで、送信中の表示を保つ。
          isPending={reopening.isPending || reopening.isSuccess}
          onPress={() =>
            reopening.mutate(undefined, {
              onSuccess: () => authClient.$store.notify("$sessionSignal"),
            })
          }
        >
          {messages.reopen}
        </Button>
        <ButtonLink fullWidth href="/account/select" variant="outline">
          {messages.chooseOther}
        </ButtonLink>
        <Button
          fullWidth
          isDisabled={!currentAccount}
          isPending={isLoggingOut}
          onPress={() => currentAccount && logOut(currentAccount)}
          variant="ghost"
        >
          {messages.logOut}
        </Button>
      </div>
    </CenteredPage>
  );
}
