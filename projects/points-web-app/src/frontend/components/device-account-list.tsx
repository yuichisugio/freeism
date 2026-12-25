import { Chip } from "@heroui/react";
import { type ReactNode, useId } from "react";

import type { DeviceAccount } from "../auth/accounts";
import { displayUserName } from "../i18n/display-names";
import { formatMessage, useMessages } from "../i18n/messages";
import { Row, RowList } from "./row-list";
import { TargetMark } from "./target-mark";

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
    <RowList>
      {accounts.map((account) => {
        const labelId = `${rowIdPrefix}-${account.userId}`;
        const name = displayUserName(account.name, messages);
        return (
          <Row
            key={account.sessionToken}
            mark={<TargetMark type="user" id={account.userId} name={name} />}
            end={actions(account, labelId)}
          >
            <span id={labelId} className="min-w-0">
              <span className="font-semibold">{name}</span>
              <span className="block text-[13px] wrap-anywhere text-muted">
                {formatMessage(messages.accounts.userId, { userId: account.userId })}
              </span>
            </span>
            {account.userId === currentUserId && (
              <Chip color="accent" size="sm">
                {messages.accounts.current}
              </Chip>
            )}
          </Row>
        );
      })}
    </RowList>
  );
}
