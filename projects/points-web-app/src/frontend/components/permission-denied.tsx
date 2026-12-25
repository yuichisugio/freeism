import { Alert } from "@heroui/react";

import { useMessages } from "../i18n/messages";

/**
 * 画面の操作の権限がないことの表示。
 * 管理できない対象の管理画面と、全体管理者でない本人の全体管理の画面で使う。
 */
export function PermissionDenied() {
  return (
    <Alert status="danger">
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>{useMessages().errorCodes.PERMISSION_DENIED}</Alert.Title>
      </Alert.Content>
    </Alert>
  );
}
