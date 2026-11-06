import { AlertDialog, Button, Spinner } from "@heroui/react";

import { useMessages } from "../i18n/messages";

/**
 * 取り消し・解除・退会のように、取り消せない操作のボタン。
 * 押すと確認のダイアログを開き、確認のボタンを押したときだけ`onConfirm`を呼ぶ。
 * 確認のボタンは、ボタンと同じ`label`とする。
 * 開閉はHeroUIのAlertDialogの標準のトリガーと`slot="close"`に任せ、閉じるとReact Ariaの標準の処理でフォーカスをボタンへ戻す。
 * 送信中（`isPending`）は、ボタンにスピナーを描く。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#入力フォーム表示補助
 * @see https://heroui.com/docs/react/components/alert-dialog
 */
export function ConfirmActionButton({
  label,
  title,
  description,
  isPending = false,
  isDisabled = false,
  onConfirm,
}: Readonly<{
  label: string;
  title: string;
  description: string;
  isPending?: boolean;
  isDisabled?: boolean;
  onConfirm: () => void;
}>) {
  const messages = useMessages();
  return (
    <AlertDialog>
      <Button variant="danger-soft" isPending={isPending} isDisabled={isDisabled}>
        {({ isPending: showsSpinner }) => (
          <>
            {showsSpinner && <Spinner color="current" size="sm" />}
            {label}
          </>
        )}
      </Button>
      <AlertDialog.Backdrop>
        <AlertDialog.Container>
          <AlertDialog.Dialog>
            <AlertDialog.Header>
              <AlertDialog.Icon status="danger" />
              <AlertDialog.Heading>{title}</AlertDialog.Heading>
            </AlertDialog.Header>
            <AlertDialog.Body>
              <p>{description}</p>
            </AlertDialog.Body>
            <AlertDialog.Footer>
              <Button slot="close" variant="tertiary">
                {messages.confirmDialog.cancel}
              </Button>
              <Button slot="close" variant="danger" onPress={onConfirm}>
                {label}
              </Button>
            </AlertDialog.Footer>
          </AlertDialog.Dialog>
        </AlertDialog.Container>
      </AlertDialog.Backdrop>
    </AlertDialog>
  );
}
