import { Alert, Button, Modal } from "@heroui/react";
import { Link, useLocation } from "@tanstack/react-router";
import { createContext, type ReactNode, use, useEffect, useState } from "react";

import { AUTH_ERROR_PATH } from "../../shared/contracts/auth";
import {
  authClient,
  LOGIN_PROVIDERS,
  type LoginProviderId,
  NEW_USER_CALLBACK_URL,
} from "../auth/auth-client";
import { formatMessage, useMessages } from "../i18n/messages";
import { useUnsavedChangesState } from "./unsaved-changes";

/**
 * ログインの種類。
 * `signIn`は開始した画面へ戻り、`addAccount`は追加したアカウントのホームへ移る。
 */
type LoginMode = "signIn" | "addAccount";

/**
 * ログインの画面を開く関数。
 */
type OpenLogin = (mode: LoginMode) => void;

const OpenLoginContext = createContext<OpenLogin | null>(null);

/**
 * ログインの画面を全画面で1つ持ち、どの画面からも`useOpenLogin()`で開けるようにする。
 * 背景には閲覧中の画面を表示したままにする。
 * `signIn`は開いている画面へ戻り、認証エラー画面から始めた場合はホームへ戻る。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 * @see ./login-dialog.test.tsx
 */
export function LoginDialogProvider({ children }: Readonly<{ children: ReactNode }>) {
  const location = useLocation();
  const [mode, setMode] = useState<LoginMode | null>(null);
  const returnsHome = mode === "addAccount" || location.pathname === AUTH_ERROR_PATH;
  return (
    <OpenLoginContext value={setMode}>
      {children}
      <LoginDialog
        mode={mode}
        callbackURL={returnsHome ? "/" : location.href}
        onClose={() => setMode(null)}
      />
    </OpenLoginContext>
  );
}

/**
 * ログインの画面を開く関数を返す。
 */
export function useOpenLogin(): OpenLogin {
  const open = use(OpenLoginContext);
  if (open === null) throw new Error("LoginDialogProvider is required");
  return open;
}

/**
 * Google・GitHubのログインのモーダル。
 * 未保存の入力があれば、ログインを始めると破棄することを案内する。
 * 閉じると中身を描かなくなり、ログインの開始の状態も消える。
 */
function LoginDialog({
  mode,
  callbackURL,
  onClose,
}: Readonly<{ mode: LoginMode | null; callbackURL: string; onClose: () => void }>) {
  const messages = useMessages();
  const { hasUnsavedChanges } = useUnsavedChangesState();
  return (
    <Modal>
      <Modal.Backdrop
        isOpen={mode !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) onClose();
        }}
      >
        <Modal.Container size="sm">
          <Modal.Dialog>
            <Modal.CloseTrigger aria-label={messages.common.close} />
            <Modal.Header>
              <Modal.Heading>
                {mode === "addAccount" ? messages.login.addAccountTitle : messages.login.title}
              </Modal.Heading>
            </Modal.Header>
            <Modal.Body className="flex flex-col gap-3">
              {mode !== null && hasUnsavedChanges() && <p>{messages.login.discardNotice}</p>}
              <LoginOptions callbackURL={callbackURL} />
            </Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

/**
 * ログインを始めるBetter Authのクライアント。
 */
type SignInClient = Pick<typeof authClient, "signIn">;

/**
 * Google・GitHubのログインのボタンと、規約への同意の案内。
 * 初回はボタンから登録することで規約に同意したことになる旨と、規約・プライバシーポリシーへのリンクを表示する。
 * 認証は同じタブで認証元の画面へ移り、初回登録は`NEW_USER_CALLBACK_URL`、それ以外は`callbackURL`へ戻る。
 * 認証元から戻った後の失敗は、`errorCallbackURL`（既定は認証エラー画面）へ移る。
 * 外部アプリの認可の途中のログイン画面は、`signInClient`に署名付きのクエリを付けるクライアントを渡し、ログインの後にサーバーが認可を続ける。
 * `startFailedMessage`は、ログインを始められなかったときの案内とする。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 * @see ./login-dialog.test.tsx
 * @see ../routes/login.test.tsx
 */
export function LoginOptions({
  callbackURL,
  errorCallbackURL = AUTH_ERROR_PATH,
  signInClient = authClient,
  startFailedMessage,
}: Readonly<{
  callbackURL: string;
  errorCallbackURL?: string;
  signInClient?: SignInClient;
  startFailedMessage?: string;
}>) {
  const messages = useMessages();
  const { discardUnsavedChanges } = useUnsavedChangesState();
  const [isStarting, setIsStarting] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);

  // 認証元の画面からブラウザの「戻る」で、移動前の画面がそのまま復元された場合に、ボタンを押せる状態へ戻す。
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setIsStarting(false);
    };
    addEventListener("pageshow", onPageShow);
    return () => removeEventListener("pageshow", onPageShow);
  }, []);

  /**
   * 認証元の画面へ移り、ログインを始める。
   * 移る前に未保存の入力を破棄し、ブラウザ標準の離脱確認を出さない。
   */
  const start = async (provider: LoginProviderId) => {
    setIsStarting(true);
    setHasFailed(false);
    discardUnsavedChanges();
    const { error } = await signInClient.signIn.social({
      provider,
      callbackURL,
      newUserCallbackURL: NEW_USER_CALLBACK_URL,
      // PRプレビューでstagingのcallbackで失敗した場合も開始元へ戻すため、originを付ける。
      errorCallbackURL: new URL(errorCallbackURL, window.location.origin).href,
    });
    if (error) {
      setHasFailed(true);
      setIsStarting(false);
    }
  };

  return (
    <>
      {LOGIN_PROVIDERS.map((provider, index) => (
        <Button
          key={provider.id}
          fullWidth
          size="lg"
          variant={index === 0 ? "primary" : "outline"}
          isDisabled={isStarting}
          onPress={() => void start(provider.id)}
        >
          {formatMessage(messages.login.continueWith, { provider: provider.label })}
        </Button>
      ))}
      <ConsentNote />
      {hasFailed && (
        <Alert status="danger" role="alert">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{startFailedMessage ?? messages.login.startFailed}</Alert.Title>
          </Alert.Content>
        </Alert>
      )}
    </>
  );
}

/**
 * 初めての登録で規約に同意したことになる旨の案内。
 * 文の中の規約とプライバシーポリシーの名前を、新しいタブで開くリンクにする。
 */
function ConsentNote() {
  const messages = useMessages();
  const links: Record<string, ReactNode> = {
    "{terms}": (
      <Link key="terms" to="/terms" target="_blank" className="underline">
        {messages.staticPages.terms}
      </Link>
    ),
    "{privacy}": (
      <Link key="privacy" to="/privacy" target="_blank" className="underline">
        {messages.staticPages.privacy}
      </Link>
    ),
  };
  return (
    <p className="text-[13px] text-muted">
      {messages.login.consent.split(/(\{\w+\})/).map((text) => links[text] ?? text)}
    </p>
  );
}
