import { Label, TextArea, TextField } from "@heroui/react";
import { useState } from "react";

import { useMessages } from "../../i18n/language.ts";
import { adminMessages } from "../../i18n/messages/admin-messages.ts";
import { ConfirmDialog } from "../confirm-dialog.tsx";
import { FailureNotice } from "../failure-notice.tsx";
import { IdentityMark } from "../identity-mark.tsx";
import { useDisplayName } from "../user-name.tsx";
import type { UserOperation } from "./admin-users.ts";

/**
 * 利用者への操作の確認。対象の表示名と利用者IDを示す。
 * 理由の入力を操作ごとに空から始めるため、確認するときだけ表示する。
 */
export function UserOperationDialog({
  operation: { type, user },
  error,
  isPending,
  onConfirm,
  onCancel,
}: {
  operation: UserOperation;
  error: Error | null;
  isPending: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const messages = useMessages(adminMessages).users;
  const { title, note, label } = messages.operations[type];
  const name = useDisplayName()(user.name);
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog
      confirmLabel={label}
      isDanger={type === "removeAdmin" || type === "ban"}
      isOpen
      isPending={isPending}
      onCancel={onCancel}
      onConfirm={() => onConfirm(reason)}
      title={title}
    >
      <div className="flex items-center gap-2.5">
        <IdentityMark id={user.userId} name={name} />
        <div className="min-w-0 wrap-anywhere">
          <p className="font-semibold">{name}</p>
          <code className="text-muted text-[13px]">{user.userId}</code>
        </div>
      </div>
      <p>{note}</p>
      {type === "ban" && (
        <TextField fullWidth onChange={setReason} value={reason}>
          <Label>{messages.reasonField}</Label>
          <TextArea rows={2} />
        </TextField>
      )}
      {error && <FailureNotice error={error} />}
    </ConfirmDialog>
  );
}
