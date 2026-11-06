import { useMutation } from "@tanstack/react-query";
import { useEffect } from "react";

import { useUnsavedChangesState } from "../components/unsaved-changes";
import { authClient } from "./auth-client";
import { authRequest } from "./auth-request";

/**
 * ログイン中の本人へ、認証元のアカウントの連携を始める操作。
 * Better Auth標準の`linkSocial`で認証元の画面へ移り、成功は`callbackPath`、失敗は`errorCallbackPath`へ`error=`を付けて戻る。
 * 2つの戻り先は、PRプレビューでstagingのcallbackから開始元へ戻すため、開始元のoriginを付けた絶対URLで渡す。
 * 移る前に未保存の入力を破棄し、ブラウザ標準の離脱確認を出さない。
 * 開始の要求の失敗は`error`で示し、認証元の画面へ移る間は`isStarting`を保つ。
 * 認証元の画面からブラウザの「戻る」で移動前の画面がそのまま復元されたら、もう一度押せる状態へ戻す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 * @see ../routes/settings/login-methods.test.tsx
 * @see ../routes/settings/connections.test.tsx
 */
export function useLinkSocial({
  callbackPath,
  errorCallbackPath,
}: {
  callbackPath: string;
  errorCallbackPath: string;
}) {
  const { discardUnsavedChanges } = useUnsavedChangesState();
  const mutation = useMutation({
    mutationFn: (provider: string) => {
      discardUnsavedChanges();
      return authRequest(
        authClient.linkSocial({
          provider,
          callbackURL: new URL(callbackPath, window.location.origin).href,
          errorCallbackURL: new URL(errorCallbackPath, window.location.origin).href,
        }),
      );
    },
  });
  const { reset } = mutation;

  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) reset();
    };
    addEventListener("pageshow", onPageShow);
    return () => removeEventListener("pageshow", onPageShow);
  }, [reset]);

  return {
    /** 指定した認証元の連携を始める。 */
    start: mutation.mutate,
    isStarting: mutation.isPending || mutation.isSuccess,
    /** 開始の要求の失敗。 */
    error: mutation.error,
  };
}
