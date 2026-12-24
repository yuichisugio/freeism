import { Alert, Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { MAXIMUM_ACCOUNTS } from "../../../shared/contracts/auth";
import { deviceAccountsQueryOptions, useAccountActions } from "../../auth/accounts";
import { DeviceAccountList } from "../../components/device-account-list";
import { LoadState } from "../../components/load-state";
import { useOpenLogin } from "../../components/login-dialog";
import { PageLayout } from "../../components/page-layout";
import { EmptyNotice } from "../../components/row-list";
import { SignInGate } from "../../components/sign-in-gate";
import { useMessages } from "../../i18n/messages";

export const Route = createFileRoute("/account/select")({
  component: AccountSelectPage,
});

/**
 * アカウントの選択画面。
 * 現在のアカウントをログアウトした後に、残ったアカウントから続けるものを選ぶ。
 * 選んだアカウントを有効にしてから、そのホームを読み込み直す。
 * アカウントのメニューの「アカウントの一覧」からも開き、アカウントごとのログアウトと追加もここで行う。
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
 */
function AccountList({ currentUserId }: Readonly<{ currentUserId: string }>) {
  const messages = useMessages();
  const openLogin = useOpenLogin();
  const accounts = useQuery(deviceAccountsQueryOptions);
  const { switchAccount, signOutAccount, signOutAll, notice } = useAccountActions();
  const isLimitReached = (accounts.data?.length ?? 0) >= MAXIMUM_ACCOUNTS;

  return (
    <PageLayout title={messages.accounts.selectTitle} width="centered">
      {notice !== null && (
        <Alert status={notice === "expired" ? "warning" : "danger"} role="alert">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{messages.accounts[notice]}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}
      <LoadState
        query={accounts}
        isEmpty={(data) => data.length === 0}
        empty={<EmptyNotice>{messages.accounts.none}</EmptyNotice>}
      >
        {(data) => (
          <DeviceAccountList
            accounts={data}
            currentUserId={currentUserId}
            actions={(account, labelId) => (
              <>
                <Button
                  size="sm"
                  aria-describedby={labelId}
                  onPress={() => void switchAccount(account)}
                >
                  {messages.accounts.continueAs}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-describedby={labelId}
                  onPress={() => void signOutAccount(account, currentUserId)}
                >
                  {messages.accounts.signOut}
                </Button>
              </>
            )}
          />
        )}
      </LoadState>
      <div className="flex flex-col gap-2.5">
        <Button
          fullWidth
          size="lg"
          variant="outline"
          isDisabled={isLimitReached}
          onPress={() => openLogin("addAccount")}
        >
          {messages.accounts.add}
        </Button>
        {isLimitReached && (
          <p className="text-[13px] text-muted">{messages.accounts.limitReached}</p>
        )}
        <Button
          fullWidth
          size="lg"
          variant="ghost"
          className="text-danger"
          onPress={() => void signOutAll()}
        >
          {messages.accounts.signOutAll}
        </Button>
      </div>
    </PageLayout>
  );
}
