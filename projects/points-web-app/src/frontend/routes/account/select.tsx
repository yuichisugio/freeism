import { Alert, Button, Chip } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId } from "react";

import { MAXIMUM_ACCOUNTS } from "../../../shared/contracts/auth";
import { deviceAccountsQueryOptions, useAccountActions } from "../../auth/accounts";
import { LoadState } from "../../components/load-state";
import { useOpenLogin } from "../../components/login-dialog";
import { PageLayout } from "../../components/page-layout";
import { SignInGate } from "../../components/sign-in-gate";
import { formatMessage, useMessages } from "../../i18n/messages";

export const Route = createFileRoute("/account/select")({
  component: AccountSelectPage,
});

/**
 * アカウントの選択画面。
 * 現在のアカウントをログアウトした後に、残ったアカウントから続けるものを選ぶ。
 * 選んだアカウントを有効にしてから、そのホームを読み込み直す。
 * ヘッダーの「アカウントの一覧」からも開き、アカウントごとのログアウトと追加もここで行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 * @see ./select.test.tsx
 */
function AccountSelectPage() {
  const messages = useMessages();
  return (
    <SignInGate title={messages.accounts.selectTitle}>
      {(user) => <AccountList currentUserId={user.id} />}
    </SignInGate>
  );
}

/**
 * ログイン中のアカウントの一覧と操作。
 * 現在のアカウントの行に選択中の印を出し、各行のボタンは行の表示名とユーザーIDを説明として読み上げる。
 */
function AccountList({ currentUserId }: Readonly<{ currentUserId: string }>) {
  const messages = useMessages();
  const openLogin = useOpenLogin();
  const accounts = useQuery(deviceAccountsQueryOptions);
  const { switchAccount, signOutAccount, signOutAll, notice } = useAccountActions();
  const rowIdPrefix = useId();
  const isLimitReached = (accounts.data?.length ?? 0) >= MAXIMUM_ACCOUNTS;

  return (
    <PageLayout title={messages.accounts.selectTitle}>
      <p className="mt-2">{messages.accounts.selectDescription}</p>
      {notice !== null && (
        <Alert status={notice === "expired" ? "warning" : "danger"} role="alert" className="mt-4">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{messages.accounts[notice]}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}
      <div className="mt-4">
        <LoadState
          query={accounts}
          isEmpty={(data) => data.length === 0}
          empty={<p>{messages.accounts.none}</p>}
        >
          {(data) => (
            <ul className="divide-y divide-separator">
              {data.map((account) => {
                const accountLabelId = `${rowIdPrefix}-${account.userId}`;
                return (
                  <li key={account.sessionToken} className="flex flex-wrap items-center gap-2 py-3">
                    <div id={accountLabelId} className="mr-auto flex flex-col">
                      <span className="font-bold">{account.name}</span>
                      <span className="text-sm">
                        {formatMessage(messages.accounts.userId, { userId: account.userId })}
                      </span>
                    </div>
                    {account.userId === currentUserId && (
                      <Chip color="accent" size="sm">
                        {messages.accounts.current}
                      </Chip>
                    )}
                    <Button
                      size="sm"
                      aria-describedby={accountLabelId}
                      onPress={() => void switchAccount(account)}
                    >
                      {messages.accounts.continueAs}
                    </Button>
                    <Button
                      size="sm"
                      variant="tertiary"
                      aria-describedby={accountLabelId}
                      onPress={() => void signOutAccount(account, currentUserId)}
                    >
                      {messages.accounts.signOut}
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </LoadState>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          isDisabled={isLimitReached}
          onPress={() => openLogin("addAccount")}
        >
          {messages.accounts.add}
        </Button>
        <Button variant="danger-soft" onPress={() => void signOutAll()}>
          {messages.accounts.signOutAll}
        </Button>
      </div>
      {isLimitReached && <p className="mt-2 text-sm">{messages.accounts.limitReached}</p>}
    </PageLayout>
  );
}
