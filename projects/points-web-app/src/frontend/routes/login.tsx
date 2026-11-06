import { Alert, Button, Spinner } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import {
  type AccountActionNotice,
  type DeviceAccount,
  deviceAccountsQueryOptions,
} from "../auth/accounts";
import { authClient, notifySessionChange, oauthAuthClient } from "../auth/auth-client";
import { authErrorKindOf } from "../auth/auth-error";
import { useSessionUser } from "../auth/session-user";
import { DeviceAccountList } from "../components/device-account-list";
import { LoadState } from "../components/load-state";
import { LoginOptions } from "../components/login-dialog";
import { PageLayout } from "../components/page-layout";
import { formatMessage, useMessages } from "../i18n/messages";

export const Route = createFileRoute("/login")({
  component: OAuthLoginPage,
});

/**
 * 認可要求の`prompt`の値の一覧を返す。
 */
function promptsOf(query: URLSearchParams): string[] {
  return (query.get("prompt") ?? "").split(" ");
}

/**
 * 認可要求が、ログイン済みでも本人のログインをもう一度求めるかを返す。
 * `prompt`の`login`と`max_age`の要求では、ログイン済みでもOAuth Providerがこの画面へ移すため、再開せずにログインを案内する。
 */
function requiresSignIn(query: URLSearchParams): boolean {
  return promptsOf(query).includes("login") || query.has("max_age");
}

/**
 * 認証元から戻った失敗の`error`・`error_description`を除いた、この画面のURLを返す。
 * ログインの戻り先と失敗の戻り先に使い、やり直すたびに失敗の値を重ねない。
 * 署名付きのクエリは、標準のクライアントが署名した項目だけを送るため、失敗の値があっても署名は崩れない。
 */
function returnURLOf(pathname: string, query: URLSearchParams): string {
  const returnQuery = new URLSearchParams(query);
  returnQuery.delete("error");
  returnQuery.delete("error_description");
  return `${pathname}?${returnQuery}`;
}

// --------------------------------------------------

/**
 * 外部アプリの認可の途中で、本人のログインかアカウントの選択が必要なときにOAuth Providerが移すログイン画面。
 * ログインのボタンは`oauthAuthClient`で送り、画面のURLの署名付きのクエリを付け、ログインの後はサーバーが標準の認可の処理を続ける。
 * 認証元での中止・失敗は、この画面へ`error`を付けて戻し、理由を案内してログインをやり直せるようにする。
 * ログイン済みなら、標準の`oauth2.continue`で認可へ戻る。
 * 登録を求める`prompt=create`の要求は、ログインの後もこの画面へ戻るため、ログイン済みの再開で続ける。
 * アカウントの選択を求める`prompt=select_account`の要求は、ログイン中のアカウントから選ばせてから再開する。
 * 改変・期限切れのクエリは標準の処理が拒否するため、失敗したら連携先のアプリからのやり直しを案内する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#同意と連携の開始
 * @see ./login.test.tsx
 */
function OAuthLoginPage() {
  const messages = useMessages();
  const user = useSessionUser();
  const location = useLocation();
  const query = new URLSearchParams(location.searchStr);
  const returnURL = returnURLOf(location.pathname, query);
  const signInError = query.get("error");
  const signInRequired = requiresSignIn(query);
  if (user === undefined)
    return <Spinner className="m-4" aria-label={messages.loadState.loading} />;
  if (user !== null && !signInRequired) {
    return promptsOf(query).includes("select_account") ? (
      <AccountSelection currentUserId={user.id} returnURL={returnURL} signInError={signInError} />
    ) : (
      <ResumeAuthorization created={promptsOf(query).includes("create")} />
    );
  }
  return (
    <PageLayout title={messages.oauthLogin.title}>
      <p className="mt-2">
        {signInRequired && user !== null
          ? messages.oauthLogin.reauthentication
          : messages.oauthLogin.description}
      </p>
      <SignInErrorAlert error={signInError} />
      <OAuthLoginOptions returnURL={returnURL} />
    </PageLayout>
  );
}

/**
 * 認可を続けるためのGoogle・GitHubのログインのボタン。
 * 署名付きのクエリを付ける`oauthAuthClient`で始め、成功・失敗のどちらもこの画面へ戻す。
 */
function OAuthLoginOptions({ returnURL }: Readonly<{ returnURL: string }>) {
  const messages = useMessages();
  return (
    <div className="mt-4 flex max-w-sm flex-col gap-3">
      <LoginOptions
        callbackURL={returnURL}
        errorCallbackURL={returnURL}
        signInClient={oauthAuthClient}
        startFailedMessage={messages.oauthLogin.startFailed}
      />
    </div>
  );
}

/**
 * 認証元から戻った失敗の理由とエラーコード。
 * 理由は、認証エラー画面と同じ`error`の値の区別で案内する。
 */
function SignInErrorAlert({ error }: Readonly<{ error: string | null }>) {
  const messages = useMessages();
  if (error === null) return null;
  return (
    <Alert status="danger" role="alert" className="mt-4">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>{messages.authError[authErrorKindOf(error)]}</Alert.Title>
        <Alert.Description>
          {formatMessage(messages.authError.code, { code: error })}
        </Alert.Description>
      </Alert.Content>
    </Alert>
  );
}

// --------------------------------------------------

/**
 * 外部アプリがアカウントの選択を求めたときの、連携するアカウントの選択。
 * ログイン中のアカウントの一覧と、別のアカウントでログインするボタンを表示する。
 * 選んだアカウントを、現在のアカウントでも標準の`multiSession.setActive`で有効にしてから、標準の`oauth2.continue`の`selected`で認可へ戻る。
 * 切替ではこのタブのセッションを取り直さず、本人の変更によるホームの読み込み直しで認可から離れないようにする。
 * ほかのタブへは、切替を知らせる。
 * 切替先のログインが期限切れなら一覧を取り直して再ログインを案内し、通信の失敗などでは失敗を案内する。
 */
function AccountSelection({
  currentUserId,
  returnURL,
  signInError,
}: Readonly<{ currentUserId: string; returnURL: string; signInError: string | null }>) {
  const messages = useMessages();
  const accounts = useQuery(deviceAccountsQueryOptions);
  const [isSwitching, setIsSwitching] = useState(false);
  const [isSelected, setIsSelected] = useState(false);
  const [notice, setNotice] = useState<AccountActionNotice>(null);

  /**
   * 選んだアカウントを有効にして、認可の再開へ進む。
   * 現在のアカウントでも有効にし、このタブが知らない切替があっても、選んだ本人で認可する。
   */
  const select = async (account: DeviceAccount) => {
    setIsSwitching(true);
    setNotice(null);
    const { error } = await authClient.multiSession.setActive({
      sessionToken: account.sessionToken,
      fetchOptions: { disableSignal: true },
    });
    if (error) {
      setNotice(error.status === 401 ? "expired" : "failed");
      setIsSwitching(false);
      if (error.status === 401) void accounts.refetch();
      return;
    }
    notifySessionChange();
    setIsSelected(true);
  };

  if (isSelected) return <ResumeAuthorization created={false} />;

  return (
    <PageLayout title={messages.oauthLogin.selectAccountTitle}>
      <p className="mt-2">{messages.oauthLogin.selectAccountDescription}</p>
      <SignInErrorAlert error={signInError} />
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
            <DeviceAccountList
              accounts={data}
              currentUserId={currentUserId}
              actions={(account, labelId) => (
                <Button
                  size="sm"
                  aria-describedby={labelId}
                  isDisabled={isSwitching}
                  onPress={() => void select(account)}
                >
                  {messages.accounts.continueAs}
                </Button>
              )}
            />
          )}
        </LoadState>
      </div>
      <h2 className="mt-6 text-lg font-bold">{messages.oauthLogin.otherAccount}</h2>
      <OAuthLoginOptions returnURL={returnURL} />
    </PageLayout>
  );
}

/**
 * ログイン済みの本人の認可を、標準の`oauth2.continue`で続ける。
 * 登録を求める`prompt=create`の要求は`created`、それ以外は`selected`で、ログイン済みの本人に決まったことを伝える。
 * 標準のクライアントが、返った移動先（同意画面か外部アプリ）へ画面を移す。
 * 退会済みの本人（`403 ACCOUNT_CLOSED`）は再開の画面へ移し、ほかの失敗は連携先のアプリからのやり直しを案内する。
 */
function ResumeAuthorization({ created }: Readonly<{ created: boolean }>) {
  const messages = useMessages();
  const navigate = useNavigate();
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    void oauthAuthClient.oauth2
      .continue(created ? { created: true } : { selected: true })
      .then(({ error }) => {
        if (error?.code === "ACCOUNT_CLOSED") {
          void navigate({ to: "/account/reopen", replace: true });
        } else if (error) {
          setHasFailed(true);
        }
      });
  }, [created, navigate]);

  return (
    <PageLayout title={messages.oauthLogin.title}>
      {hasFailed ? (
        <Alert status="danger" role="alert" className="mt-4">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{messages.oauthLogin.resumeFailed}</Alert.Title>
          </Alert.Content>
        </Alert>
      ) : (
        <output className="mt-2 flex items-center gap-2">
          <Spinner size="sm" aria-hidden />
          {messages.oauthLogin.resuming}
        </output>
      )}
    </PageLayout>
  );
}
