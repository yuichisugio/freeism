import { Chip } from "@heroui/react";
import { type ReactNode, useId } from "react";

import type { DeviceAccount } from "../auth/accounts";
import { displayUserName } from "../i18n/display-names";
import { formatMessage, useMessages } from "../i18n/messages";

/**
 * このブラウザでログイン中のアカウントの一覧。
 * 各行に表示名とユーザーIDを表示し、現在のアカウントの行に選択中の印を出す。
 * `actions`は行の操作のボタンを描き、渡した`labelId`を`aria-describedby`に付けて、行の表示名とユーザーIDを説明として読み上げさせる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 * @see ../routes/account/select.test.tsx
 * @see ../routes/login.test.tsx
 */
export function DeviceAccountList({
  accounts,
  currentUserId,
  actions,
}: Readonly<{
  accounts: DeviceAccount[];
  currentUserId: string;
  actions: (account: DeviceAccount, labelId: string) => ReactNode;
}>) {
  const messages = useMessages();
  const rowIdPrefix = useId();
  return (
    <ul className="divide-y divide-separator">
      {accounts.map((account) => {
        const labelId = `${rowIdPrefix}-${account.userId}`;
        return (
          <li key={account.sessionToken} className="flex flex-wrap items-center gap-2 py-3">
            <div id={labelId} className="mr-auto flex flex-col">
              <span className="font-bold">{displayUserName(account.name, messages)}</span>
              <span className="text-sm">
                {formatMessage(messages.accounts.userId, { userId: account.userId })}
              </span>
            </div>
            {account.userId === currentUserId && (
              <Chip color="accent" size="sm">
                {messages.accounts.current}
              </Chip>
            )}
            {actions(account, labelId)}
          </li>
        );
      })}
    </ul>
  );
}
