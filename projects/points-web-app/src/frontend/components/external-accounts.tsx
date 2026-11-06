import { Chip } from "@heroui/react";

import type { ProfileExternalAccount } from "../../shared/contracts/user-profile";
import { formatDateTime } from "../i18n/format";
import { formatMessage, useMessages } from "../i18n/messages";
import { ExternalLink } from "./target-display";

/**
 * Accountsが提供した外部アカウントの一覧。
 * サービス・表示名・検証の状態、識別子、証明方法と成功日時、連携日時を表示する。
 * 0件なら何も表示しない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#連携情報の更新と公開
 */
export function ExternalAccountList({
  accounts,
}: Readonly<{ accounts: readonly ProfileExternalAccount[] }>) {
  const messages = useMessages();
  if (accounts.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2 pl-4">
      {accounts.map((account, index) => (
        // 外部アカウントは一覧の中のIDを持たないため、提供された順で区別する。
        // oxlint-disable-next-line react/no-array-index-key
        <li key={index} className="flex flex-col gap-1 border-l border-separator pl-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">
              {account.service ?? messages.userProfile.unknownService}
            </span>
            {account.displayName !== null && <span>{account.displayName}</span>}
            <Chip
              size="sm"
              color={account.verificationStatus === "verified" ? "success" : "default"}
            >
              {messages.userProfile.verificationStatus[account.verificationStatus]}
            </Chip>
          </div>
          <ul className="text-sm">
            {account.identifiers.map((identifier) => (
              <li key={JSON.stringify(identifier)}>
                {identifier.type === "url" ? (
                  <ExternalLink href={identifier.url} />
                ) : identifier.type === "provider_account" ? (
                  `${identifier.provider}: ${identifier.accountId}`
                ) : (
                  `${identifier.provider}: @${identifier.username}`
                )}
              </li>
            ))}
            {account.verifications.map((verification) => (
              <li key={verification.method}>
                {formatMessage(messages.userProfile.verification, {
                  method: messages.userProfile.verificationMethods[verification.method],
                  verifiedAt:
                    verification.verifiedAt === null
                      ? "-"
                      : formatDateTime(verification.verifiedAt),
                })}
              </li>
            ))}
            {account.linkedAt !== null && (
              <li>
                {formatMessage(messages.userProfile.linkedAt, {
                  linkedAt: formatDateTime(account.linkedAt),
                })}
              </li>
            )}
          </ul>
        </li>
      ))}
    </ul>
  );
}
