import { Button } from "@heroui/react";

import type { IssuedClaim } from "../../../shared/contracts/claims.ts";
import { useMessages } from "../../i18n/language.ts";
import { claimMessages } from "../../i18n/messages/claim-messages.ts";
import { useApiMutation } from "../../query/api-mutation.ts";
import { CopyButton } from "../copy-button.tsx";
import { FailureNotice } from "../failure-notice.tsx";
import { Notice } from "../notice.tsx";

/**
 * 落札証明の検証用URLの発行。
 * URLと証明コードは発行した直後だけ表示し、画面を離れると、もう一度は表示しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#トークンによる検証
 */
export function ClaimIssue({ settlementId }: { settlementId: string }) {
  const messages = useMessages(claimMessages);
  const issue = useApiMutation<void, IssuedClaim>(() => ({
    method: "POST",
    path: "/claims",
    body: { settlementId },
  }));

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <Button isPending={issue.isPending} onPress={() => issue.mutate()} variant="outline">
          {messages.issue}
        </Button>
        <span className="text-muted text-[13px]">{messages.reissueNotice}</span>
      </div>
      {issue.error && <FailureNotice error={issue.error} />}
      {issue.data && <IssuedToken token={issue.data.token} />}
    </div>
  );
}

// --------------------------------------------------

function IssuedToken({ token }: { token: string }) {
  const messages = useMessages(claimMessages);
  const url = `${location.origin}/claims/verify?token=${encodeURIComponent(token)}`;
  const codeText = messages.codeText(token);
  return (
    <>
      <Notice isFocused status="success">
        <p>{messages.paste}</p>
        <p className="text-[13px]">{messages.shortMemo}</p>
        <p className="text-[13px]">{messages.shownOnce}</p>
      </Notice>
      <div className="grid justify-items-start gap-1.5">
        <code className="wrap-anywhere">{url}</code>
        <CopyButton text={url}>{messages.copyUrl}</CopyButton>
      </div>
      <div className="grid justify-items-start gap-1.5">
        <code className="wrap-anywhere">{codeText}</code>
        <CopyButton text={codeText}>{messages.copyCode}</CopyButton>
      </div>
    </>
  );
}
