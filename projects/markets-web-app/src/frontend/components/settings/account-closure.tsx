import { Button } from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import type { AccountStatus } from "../../../shared/contracts/users.ts";
import { accountsQuery } from "../../auth/accounts.ts";
import { clearReturnPath } from "../../auth/return-path.ts";
import { useViewerUser } from "../../auth/viewer.tsx";
import { useMessages } from "../../i18n/language.ts";
import { settingsMessages } from "../../i18n/messages/settings-messages.ts";
import { useApiMutation } from "../../query/api-mutation.ts";
import { ConfirmDialog } from "../confirm-dialog.tsx";
import { Panel, Section } from "../panel.tsx";
import { BlockedFailure } from "./blocking-auctions.tsx";
import { BulletList } from "./bullet-list.tsx";

/**
 * 退会の確認と確定。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#退会と再開
 */
export function AccountClosure() {
  const messages = useMessages(settingsMessages).closure;
  const { userId, isAppAdmin } = useViewerUser();
  const queryClient = useQueryClient();
  const router = useRouter();
  const [isConfirming, setIsConfirming] = useState(false);
  const closure = useApiMutation<void, AccountStatus>(() => ({
    method: "POST",
    path: "/me/closure",
    body: {},
  }));

  /** 本人のログインはすべて終わるため、残ったログインの選択かホームを、画面全体を読み込み直して開く。 */
  const leave = async () => {
    const accounts = await queryClient.fetchQuery(accountsQuery).catch(() => []);
    const hasOtherLogin = accounts.some((account) => account.userId !== userId);
    // 前の人が見ていた画面を、次の人へ示さない。
    clearReturnPath();
    await router.navigate({
      to: hasOtherLogin ? "/account/select" : "/",
      reloadDocument: true,
      replace: true,
      ignoreBlocker: true,
    });
  };

  return (
    <Section title={messages.title}>
      <Panel>
        {closure.error && <BlockedFailure error={closure.error} note={messages.cancelScheduled} />}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p>{messages.description}</p>
          <Button onPress={() => setIsConfirming(true)} variant="danger-soft">
            {messages.start}
          </Button>
        </div>
      </Panel>
      <ConfirmDialog
        confirmLabel={messages.start}
        isOpen={isConfirming}
        isPending={closure.isPending || closure.isSuccess}
        onCancel={() => setIsConfirming(false)}
        onConfirm={() =>
          closure.mutate(undefined, {
            onSuccess: () => void leave(),
            onError: () => setIsConfirming(false),
          })
        }
        title={messages.confirmTitle}
      >
        <h3 className="font-semibold">{messages.deletedTitle}</h3>
        <BulletList items={[...messages.deleted, ...(isAppAdmin ? [messages.adminRole] : [])]} />
        <h3 className="font-semibold">{messages.keptTitle}</h3>
        <BulletList items={messages.kept} />
      </ConfirmDialog>
    </Section>
  );
}
