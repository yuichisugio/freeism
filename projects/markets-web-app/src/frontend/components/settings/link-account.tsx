import { useMutation } from "@tanstack/react-query";
import * as v from "valibot";

import { authClient, callAuth } from "../../auth/auth-client.ts";
import { classifyAuthFailure } from "../../auth/auth-failure.ts";
import { useMessages } from "../../i18n/language.ts";
import { authMessages } from "../../i18n/messages/auth-messages.ts";
import { settingsMessages } from "../../i18n/messages/settings-messages.ts";
import { searchChoice, searchText } from "../../search-params.ts";
import { Notice } from "../notice.tsx";

/** 認証元から戻ったURLの、連携の結果。 */
export const linkResultSearchSchema = v.object({
  linkResult: searchChoice(v.literal("LINKED")),
  error: searchText,
});

/**
 * 現在の本人への連携を始め、認証元の画面へ移る。
 * `returnUrl`は、結果を表示する設定の画面のURLとする。
 */
export function useStartLink(returnUrl: string) {
  return useMutation({
    mutationFn: (provider: string) =>
      callAuth(
        authClient.linkSocial({
          provider,
          callbackURL: `${returnUrl}?linkResult=LINKED`,
          errorCallbackURL: returnUrl,
        }),
      ),
  });
}

/** 認証元から戻った後の、連携の成功か失敗の案内。 */
export function LinkResult({
  result: { linkResult, error },
  linkedMessage,
  linkedToOtherMessage,
}: {
  result: v.InferOutput<typeof linkResultSearchSchema>;
  linkedMessage: string;
  linkedToOtherMessage: string;
}) {
  const { failures } = useMessages(authMessages);
  const { errorCode } = useMessages(settingsMessages);
  if (error) {
    const kind = classifyAuthFailure(error);
    return (
      <Notice status="danger">
        <p>{kind === "linkedToOther" ? linkedToOtherMessage : failures[kind]}</p>
        <p className="text-[13px]">
          {errorCode}
          <code>{error}</code>
        </p>
      </Notice>
    );
  }
  if (!linkResult) return null;
  return (
    <Notice isFocused status="success">
      {linkedMessage}
    </Notice>
  );
}
