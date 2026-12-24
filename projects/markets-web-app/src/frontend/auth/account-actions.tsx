import { AlertDialog, Button } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { getGlobalBroadcastChannel } from "better-auth/client";
import { createContext, type ReactNode, use, useMemo } from "react";

import { FailureNotice } from "../components/failure-notice.tsx";
import { Notice } from "../components/notice.tsx";
import { useUnsavedChanges } from "../components/unsaved-changes.tsx";
import { useDisplayName } from "../components/user-name.tsx";
import { useMessages } from "../i18n/language.ts";
import { authMessages } from "../i18n/messages/auth-messages.ts";
import { commonMessages } from "../i18n/messages/common-messages.ts";
import { type Account, accountsQuery, isExpiredLogin } from "./accounts.ts";
import { authClient, callAuth } from "./auth-client.ts";
import { useLogin } from "./login-modal.tsx";
import { clearReturnPath } from "./return-path.ts";

/** 期限が切れたアカウントへ切り替えようとした失敗。 */
class ExpiredAccountError extends Error {
  readonly account: Account;

  constructor(account: Account, cause: unknown) {
    super("The login of the account has expired", { cause });
    this.account = account;
  }
}

type AccountCommand =
  | { type: "switch"; account: Account }
  | { type: "logOut"; account: Account }
  | { type: "logOutAll" };

interface AccountActions {
  /** アカウントを切り替えて、切替先のホームを開く。 */
  switchTo: (account: Account) => void;
  /** 1つのアカウントをログアウトする。現在のアカウントなら、選択画面かホームへ移る。 */
  logOut: (account: Account) => void;
  /** このブラウザの全アカウントをログアウトして、ホームを開く。 */
  logOutAll: () => void;
  isPending: boolean;
}

const AccountActionsContext = createContext<AccountActions | null>(null);

/**
 * アカウントの切替とログアウトを、どの画面からも使えるようにする。
 * 失敗したときは、画面を読み込み直さずに、モーダルで案内する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のmarketsアカウントの切り替え
 */
export function AccountActionsProvider({ children }: { children: ReactNode }) {
  const { mutate, isPending, error, reset } = useMutation({ mutationFn: useRunCommand() });
  const actions = useMemo<AccountActions>(
    () => ({
      switchTo: (account) => mutate({ type: "switch", account }),
      logOut: (account) => mutate({ type: "logOut", account }),
      logOutAll: () => mutate({ type: "logOutAll" }),
      isPending,
    }),
    [mutate, isPending],
  );

  return (
    <AccountActionsContext value={actions}>
      {children}
      <AccountFailureDialog error={error} onClose={reset} />
    </AccountActionsContext>
  );
}

export function useAccountActions(): AccountActions {
  const actions = use(AccountActionsContext);
  if (!actions) throw new Error("AccountActionsProvider is missing");
  return actions;
}

// --------------------------------------------------

function useRunCommand() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { confirmDiscard } = useUnsavedChanges();

  /** 本人が変わった後に、画面全体を読み込み直す。破棄は確認済みのため、離脱を確認しない。 */
  const reload = (to: "/" | "/account/select") => {
    // 前の人が見ていた画面を、次の人へ示さない。
    clearReturnPath();
    return router.navigate({ to, reloadDocument: true, replace: true, ignoreBlocker: true });
  };
  const removeFromList = ({ userId }: Account) =>
    queryClient.setQueryData(accountsQuery.queryKey, (accounts) =>
      accounts?.filter((account) => account.userId !== userId),
    );

  const switchTo = async (account: Account) => {
    // 選択画面で現在のアカウントを選んだ場合は、本人を変えずにホームを開く。
    if (!account.isCurrent) {
      await activate(account).catch((error: Error) => {
        if (!isExpiredLogin(error)) throw error;
        removeFromList(account);
        throw new ExpiredAccountError(account, error);
      });
      notifyOtherTabs();
    }
    await reload("/");
  };

  const logOut = async (account: Account) => {
    const accounts = await queryClient.ensureQueryData(accountsQuery);
    const current = accounts.find(({ isCurrent }) => isCurrent);
    if (current && !account.isCurrent) {
      await revoke(account);
      removeFromList(account);
      return;
    }
    if (account.isCurrent && !(await confirmDiscard())) return;
    // ログアウトには有効なセッションが必要なため、現在のアカウントがなければ、先に有効にする。
    if (!current) await activate(account);
    await revoke(account);
    notifyOtherTabs();
    await reload(accounts.length > 1 ? "/account/select" : "/");
  };

  return async (command: AccountCommand) => {
    if (command.type === "logOut") return logOut(command.account);
    if (!(await confirmDiscard())) return;
    if (command.type === "switch") return switchTo(command.account);
    await callAuth(authClient.signOut());
    await reload("/");
  };
}

function activate({ sessionToken }: Account) {
  return callAuth(authClient.multiSession.setActive({ sessionToken }));
}

async function revoke({ sessionToken, isSwitchable }: Account) {
  await (isSwitchable
    ? callAuth(authClient.multiSession.revoke({ sessionToken }))
    : callAuth(authClient.revokeSession({ token: sessionToken })));
}

/** ほかのタブに、セッションを取り直させる。`signOut()`は、標準で知らせる。 */
function notifyOtherTabs() {
  getGlobalBroadcastChannel().post({
    event: "session",
    data: { trigger: "getSession" },
    clientId: crypto.randomUUID(),
  });
}

function AccountFailureDialog({ error, onClose }: { error: Error | null; onClose: () => void }) {
  const messages = useMessages(authMessages);
  const { close } = useMessages(commonMessages);
  const displayName = useDisplayName();
  const openLogin = useLogin();
  const isExpired = error instanceof ExpiredAccountError;

  return (
    <AlertDialog.Backdrop
      isKeyboardDismissDisabled={false}
      isOpen={error !== null}
      onOpenChange={(isOpen) => !isOpen && onClose()}
    >
      <AlertDialog.Container>
        <AlertDialog.Dialog className="max-w-120">
          <AlertDialog.Header>
            <AlertDialog.Heading>{messages.accounts.failedTitle}</AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body className="text-foreground">
            {isExpired ? (
              <Notice isAlert status="warning">
                {messages.accounts.expired(displayName(error.account.name))}
              </Notice>
            ) : (
              error && <FailureNotice error={error} />
            )}
          </AlertDialog.Body>
          <AlertDialog.Footer className="*:flex-1">
            <Button onPress={onClose} variant="outline">
              {close}
            </Button>
            {isExpired && (
              <Button
                onPress={() => {
                  onClose();
                  openLogin({ isAddingAccount: true });
                }}
              >
                {messages.login}
              </Button>
            )}
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  );
}
