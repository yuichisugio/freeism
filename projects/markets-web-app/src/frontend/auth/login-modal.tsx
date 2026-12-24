import { Button, Modal } from "@heroui/react";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { createContext, type ReactNode, use, useCallback, useState } from "react";

import {
  AUTH_ERROR_PATH,
  LOGIN_PROVIDER_IDS,
  MAXIMUM_SESSIONS,
} from "../../shared/contracts/auth.ts";
import { TextLink } from "../components/app-link.tsx";
import { FailureNotice } from "../components/failure-notice.tsx";
import { Notice } from "../components/notice.tsx";
import { QueryResult } from "../components/query-result.tsx";
import { useUnsavedChanges } from "../components/unsaved-changes.tsx";
import { useMessages } from "../i18n/language.ts";
import { authMessages } from "../i18n/messages/auth-messages.ts";
import { commonMessages } from "../i18n/messages/common-messages.ts";
import { useAccounts } from "./accounts.ts";
import { authClient, callAuth } from "./auth-client.ts";
import { clearReturnPath, saveReturnPath } from "./return-path.ts";

/** 初回登録の後に開く、プロフィールの設定を案内する画面。 */
const WELCOME_PATH = "/settings?welcome=1";

const PROVIDER_NAMES = {
  google: "Google",
  github: "GitHub",
} satisfies Record<(typeof LOGIN_PROVIDER_IDS)[number], string>;

/**
 * ログインの開き方。
 * `callbackPath`を省いた通常のログインは、成功後に今の画面へ戻り、そのパスを「戻るリンク」のために保存する。
 */
export interface LoginOptions {
  /** 別のアカウントの追加か。成功後は、追加したアカウントのホームを開く。 */
  isAddingAccount?: boolean;
  /** 成功後に開くパス。 */
  callbackPath?: string;
  /** 初回登録の後に開くパス。省くと、設定の画面を開く。 */
  newUserCallbackPath?: string;
}

type OpenLogin = (options?: LoginOptions) => void;

const LoginContext = createContext<OpenLogin | null>(null);

/** ログインのモーダルを、どの画面からも開けるようにする。 */
export function LoginProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [options, setOptions] = useState<LoginOptions>({});
  const openLogin = useCallback<OpenLogin>((nextOptions = {}) => {
    setOptions(nextOptions);
    setIsOpen(true);
  }, []);

  return (
    <LoginContext value={openLogin}>
      {children}
      <LoginModal isOpen={isOpen} onOpenChange={setIsOpen} options={options} />
    </LoginContext>
  );
}

/**
 * ログインのモーダルを開く関数を使う。
 * @example <Button onPress={() => openLogin()}>ログイン</Button>
 */
export function useLogin(): OpenLogin {
  const openLogin = use(LoginContext);
  if (!openLogin) throw new Error("LoginProvider is missing");
  return openLogin;
}

// --------------------------------------------------

function LoginModal({
  isOpen,
  onOpenChange,
  options,
}: {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  options: LoginOptions;
}) {
  const messages = useMessages(authMessages).modal;
  const { close } = useMessages(commonMessages);
  return (
    <Modal.Backdrop isOpen={isOpen} onOpenChange={onOpenChange}>
      <Modal.Container>
        <Modal.Dialog className="max-w-100">
          <Modal.CloseTrigger aria-label={close} />
          <Modal.Header>
            <Modal.Heading>
              {options.isAddingAccount ? messages.addAccount : messages.login}
            </Modal.Heading>
          </Modal.Header>
          <Modal.Body className="text-foreground">
            {options.isAddingAccount ? (
              <AccountLimit>
                <LoginForm onLeave={() => onOpenChange(false)} options={options} />
              </AccountLimit>
            ) : (
              <LoginForm onLeave={() => onOpenChange(false)} options={options} />
            )}
          </Modal.Body>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

/** ログインできるアカウントの数が上限に達していれば、追加を始めずにログアウトを案内する。 */
function AccountLimit({ children }: { children: ReactNode }) {
  const messages = useMessages(authMessages).modal;
  return (
    <QueryResult query={useAccounts()}>
      {(accounts) =>
        accounts.length < MAXIMUM_SESSIONS ? (
          children
        ) : (
          <Notice status="warning">{messages.limit(MAXIMUM_SESSIONS)}</Notice>
        )
      }
    </QueryResult>
  );
}

function LoginForm({ options, onLeave }: { options: LoginOptions; onLeave: () => void }) {
  const messages = useMessages(authMessages).modal;
  const { hasUnsavedChanges } = useUnsavedChanges();
  const login = useStartLogin(options);

  return (
    <div className="grid gap-3">
      {hasUnsavedChanges && <Notice status="warning">{messages.discardNotice}</Notice>}
      {login.error && <FailureNotice error={login.error} />}
      {LOGIN_PROVIDER_IDS.map((provider) => (
        <Button
          fullWidth
          isDisabled={login.isPending && login.variables !== provider}
          isPending={login.isPending && login.variables === provider}
          key={provider}
          onPress={() => login.mutate(provider)}
          size="lg"
          variant={provider === "google" ? "primary" : "outline"}
        >
          {messages.continueWith(PROVIDER_NAMES[provider])}
        </Button>
      ))}
      <p className="text-muted text-[13px]">
        {messages.consent.before}
        <TextLink href="/terms" onPress={onLeave}>
          {messages.consent.terms}
        </TextLink>
        {messages.consent.between}
        <TextLink href="/privacy" onPress={onLeave}>
          {messages.consent.privacy}
        </TextLink>
        {messages.consent.after}
      </p>
    </div>
  );
}

/** 認証元の画面へ移る。始められなければ、今の画面に残る。 */
function useStartLogin({ isAddingAccount, callbackPath, newUserCallbackPath }: LoginOptions) {
  const router = useRouter();
  const { setDiscarded } = useUnsavedChanges();

  return useMutation({
    mutationFn: async (provider: (typeof LOGIN_PROVIDER_IDS)[number]) => {
      const currentPath = router.state.location.href;
      if (isAddingAccount) clearReturnPath();
      else if (callbackPath === undefined) saveReturnPath(currentPath);

      setDiscarded(true);
      await callAuth(
        authClient.signIn.social({
          provider,
          callbackURL: isAddingAccount ? "/" : (callbackPath ?? currentPath),
          newUserCallbackURL: newUserCallbackPath ?? WELCOME_PATH,
          // PRプレビューでは、stagingのcallbackで失敗しても開始元へ戻すため、originを付ける。
          errorCallbackURL: `${location.origin}${AUTH_ERROR_PATH}`,
        }),
      );
    },
    onError: () => setDiscarded(false),
  });
}
