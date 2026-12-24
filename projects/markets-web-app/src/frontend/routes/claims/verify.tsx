import { Button, FieldError, Input, Label, TextField } from "@heroui/react";
import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import * as v from "valibot";

import type { Claim } from "../../../shared/contracts/claims.ts";
import { ApiError } from "../../api/api-client.ts";
import { useLogin } from "../../auth/login-modal.tsx";
import { useViewer } from "../../auth/viewer.tsx";
import {
  clearPendingClaimToken,
  readPendingClaimToken,
  savePendingClaimToken,
} from "../../components/claims/pending-claim-token.ts";
import { LoadFailure } from "../../components/failure-notice.tsx";
import { Notice } from "../../components/notice.tsx";
import { PageHeading } from "../../components/panel.tsx";
import { EmptyMessage, Loading } from "../../components/query-result.tsx";
import { useMessages } from "../../i18n/language.ts";
import { authMessages } from "../../i18n/messages/auth-messages.ts";
import { claimMessages } from "../../i18n/messages/claim-messages.ts";
import { errorMessages } from "../../i18n/messages/error-messages.ts";
import { layoutMessages } from "../../i18n/messages/layout-messages.ts";
import { useApiPreview } from "../../query/api-mutation.ts";
import { searchText } from "../../search-params.ts";

const VERIFY_PATH = "/claims/verify";

export const Route = createFileRoute("/claims/verify")({
  validateSearch: v.object({ token: searchText }),
  component: VerifyClaimScreen,
});

/**
 * 落札証明の検証。
 * 共通のログインの案内は今のURLを戻り先にするため、`access`を付けず、トークンをURLから移してから案内する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#トークンによる検証
 */
function VerifyClaimScreen() {
  const { claimVerification } = useMessages(layoutMessages);
  return (
    <div className="mx-auto max-w-155">
      <PageHeading>{claimVerification}</PageHeading>
      <VerifyClaim />
    </div>
  );
}

// --------------------------------------------------

function VerifyClaim() {
  const viewer = useViewer();
  switch (viewer.status) {
    case "loading":
      return <Loading />;
    case "failed":
      return (
        <LoadFailure
          error={viewer.error}
          isReloading={viewer.isReloading}
          onReload={viewer.reload}
        />
      );
    case "guest":
      return <LoginGuide />;
    case "user":
      return <Verification />;
  }
}

/** ログインの案内。URLのトークンは、ログインから戻るまで`sessionStorage`へ預ける。 */
function LoginGuide() {
  const { token } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { login } = useMessages(authMessages);
  const { loginRequired } = useMessages(claimMessages);
  const openLogin = useLogin();
  useEffect(() => {
    if (!token) return;
    savePendingClaimToken(token);
    void navigate({ search: {}, replace: true });
  }, [token, navigate]);

  return (
    <EmptyMessage>
      <p>{loginRequired}</p>
      <Button
        isDisabled={Boolean(token)}
        onPress={() => openLogin({ callbackPath: VERIFY_PATH, newUserCallbackPath: VERIFY_PATH })}
      >
        {login}
      </Button>
    </EmptyMessage>
  );
}

/** URLか預けたトークンの検証と、証明コードの入力欄。 */
function Verification() {
  const { token } = Route.useSearch();
  const navigate = Route.useNavigate();
  const messages = useMessages(claimMessages);
  const verification = useApiPreview<string, Claim>((claimToken) => ({
    path: "/claims/verifications",
    body: { token: claimToken },
  }));
  const isInvalid =
    verification.error instanceof ApiError && verification.error.code === "RESOURCE_NOT_FOUND";

  const verify = (claimToken: string) => {
    verification.mutate(claimToken, {
      onSuccess: ({ claimId }) => {
        clearPendingClaimToken();
        void navigate({ to: "/claims/$claimId", params: { claimId }, replace: true });
      },
      onError: (error) => {
        // 通信の失敗や回数の制限では、読み込み直しても検証できるように、トークンを残す。
        if (!(error instanceof ApiError) || error.code !== "RESOURCE_NOT_FOUND") return;
        clearPendingClaimToken();
        void navigate({ search: {}, replace: true });
      },
    });
  };
  const [receivedToken] = useState(() => token || readPendingClaimToken());
  useEffect(() => {
    if (receivedToken) verify(receivedToken);
    // 受け取ったトークンの検証は、画面を開いたときに一度だけ行う。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="grid gap-5">
      <TokenForm isPending={verification.isPending} onSubmit={verify} />
      {isInvalid && <Notice status="danger">{messages.invalid}</Notice>}
      {verification.error && !isInvalid && (
        <LoadFailure
          error={verification.error}
          isReloading={verification.isPending}
          onReload={() => verify(verification.variables!)}
        />
      )}
    </div>
  );
}

function TokenForm({
  isPending,
  onSubmit,
}: {
  isPending: boolean;
  onSubmit: (token: string) => void;
}) {
  const messages = useMessages(claimMessages);
  const { input } = useMessages(errorMessages);
  const [text, setText] = useState("");
  const [isRejected, setIsRejected] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const token = extractToken(text);
    setIsRejected(!token);
    if (token) onSubmit(token);
  };

  return (
    <form className="flex items-start gap-2" noValidate onSubmit={submit}>
      <TextField
        className="flex-1"
        isInvalid={isRejected}
        onChange={(value) => {
          setText(value);
          setIsRejected(false);
        }}
        value={text}
      >
        <Label>{messages.token}</Label>
        <Input autoComplete="off" placeholder="clm_" spellCheck="false" />
        <FieldError>{text.trim() ? messages.invalid : input.REQUIRED}</FieldError>
      </TextField>
      <Button className="mt-6" isPending={isPending} type="submit">
        {messages.verify}
      </Button>
    </form>
  );
}

/** 貼り付けた検証用URLや注文メモから、証明コードだけを取り出す。 */
function extractToken(text: string): string | undefined {
  return /clm_[0-9A-Za-z]{22}/.exec(text)?.[0];
}
