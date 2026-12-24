import { Button } from "@heroui/react";
import { createFileRoute } from "@tanstack/react-router";

import { useAccountActions } from "../../auth/account-actions.tsx";
import { type Account, useAccounts } from "../../auth/accounts.ts";
import { useLogin } from "../../auth/login-modal.tsx";
import { IdentityMark } from "../../components/identity-mark.tsx";
import { CenteredPage } from "../../components/panel.tsx";
import { EmptyMessage, QueryResult } from "../../components/query-result.tsx";
import { useDisplayName } from "../../components/user-name.tsx";
import { useMessages } from "../../i18n/language.ts";
import { authMessages } from "../../i18n/messages/auth-messages.ts";

export const Route = createFileRoute("/account/select")({
  staticData: { frame: "procedure" },
  component: AccountSelectScreen,
});

/**
 * このブラウザでログイン中のアカウントを選ぶ画面。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#複数のmarketsアカウントの切り替え
 */
function AccountSelectScreen() {
  const messages = useMessages(authMessages);
  const { logOutAll, isPending } = useAccountActions();
  const openLogin = useLogin();
  return (
    <CenteredPage title={messages.select.title}>
      <QueryResult query={useAccounts()}>
        {(accounts) =>
          accounts.length === 0 ? (
            <EmptyMessage>
              <p>{messages.select.empty}</p>
              <Button onPress={() => openLogin({ callbackPath: "/" })}>{messages.login}</Button>
            </EmptyMessage>
          ) : (
            <>
              <ul className="bg-surface-secondary divide-separator divide-y rounded-3xl">
                {accounts.map((account) => (
                  <AccountRow account={account} key={account.userId} />
                ))}
              </ul>
              <Button
                fullWidth
                onPress={() => openLogin({ isAddingAccount: true })}
                variant="outline"
              >
                {messages.accounts.add}
              </Button>
              <Button fullWidth isDisabled={isPending} onPress={logOutAll} variant="ghost">
                {messages.accounts.logOutAll}
              </Button>
            </>
          )
        }
      </QueryResult>
    </CenteredPage>
  );
}

function AccountRow({ account }: { account: Account }) {
  const { select } = useMessages(authMessages);
  const { switchTo, logOut, isPending } = useAccountActions();
  const name = useDisplayName()(account.name);
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-2.5">
      <IdentityMark id={account.userId} name={name} />
      <div className="mr-auto min-w-0 flex-1">
        <p className="font-semibold wrap-anywhere">{name}</p>
        <p className="text-muted text-xs wrap-anywhere">
          <code>{account.userId}</code>
        </p>
        {account.isCurrent && <p className="text-xs font-semibold">{select.current}</p>}
      </div>
      <Button
        aria-label={select.logOutAccount(name)}
        isDisabled={isPending}
        onPress={() => logOut(account)}
        variant="ghost"
      >
        {select.logOut}
      </Button>
      <Button
        aria-label={select.chooseAccount(name)}
        isDisabled={isPending}
        onPress={() => switchTo(account)}
      >
        {select.choose}
      </Button>
    </li>
  );
}
