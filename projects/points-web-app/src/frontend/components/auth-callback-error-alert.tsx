import { Alert } from "@heroui/react";

import { formatMessage, useMessages } from "../i18n/messages";

/**
 * 認証元から戻った失敗の案内。
 * 題と理由の案内に、問い合わせに使うエラーコード（callbackの`error`の値）を添える。
 * ログイン・ログイン手段の追加・Accounts連携の画面で使う。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#accounts認証apiの処理
 */
export function AuthCallbackErrorAlert({
  title,
  message,
  code,
  className,
}: Readonly<{ title: string; message?: string; code: string; className?: string }>) {
  const messages = useMessages();
  return (
    <Alert status="danger" role="alert" className={className}>
      <Alert.Indicator />
      <Alert.Content>
        <Alert.Title>{title}</Alert.Title>
        <Alert.Description>
          {message !== undefined && <p>{message}</p>}
          <p className="text-xs">{formatMessage(messages.authError.code, { code })}</p>
        </Alert.Description>
      </Alert.Content>
    </Alert>
  );
}
