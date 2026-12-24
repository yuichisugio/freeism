import { AlertDialog, Button } from "@heroui/react";
import type { ReactNode } from "react";

import { useMessages } from "../i18n/language.ts";
import { commonMessages } from "../i18n/messages/common-messages.ts";

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** 元に戻せない操作では、確定のボタンを危険の色にする。 */
  isDanger?: boolean;
  isPending?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** 操作の前の確認のモーダル。Escapeでも取りやめる。 */
export function ConfirmDialog({
  isOpen,
  title,
  children,
  confirmLabel,
  cancelLabel,
  isDanger = true,
  isPending = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const messages = useMessages(commonMessages);
  return (
    <AlertDialog.Backdrop
      isKeyboardDismissDisabled={isPending}
      isOpen={isOpen}
      onOpenChange={(nextIsOpen) => !nextIsOpen && onCancel()}
    >
      <AlertDialog.Container>
        <AlertDialog.Dialog className="max-w-120">
          <AlertDialog.Header>
            <AlertDialog.Heading>{title}</AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body className="text-foreground grid gap-3">{children}</AlertDialog.Body>
          <AlertDialog.Footer className="*:flex-1">
            <Button isDisabled={isPending} onPress={onCancel} variant="outline">
              {cancelLabel ?? messages.cancel}
            </Button>
            <Button
              isPending={isPending}
              onPress={onConfirm}
              variant={isDanger ? "danger" : "primary"}
            >
              {confirmLabel}
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  );
}
