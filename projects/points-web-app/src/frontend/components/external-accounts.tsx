import { Chip } from "@heroui/react";
import { Link as LinkIcon } from "lucide-react";

import type { ProfileExternalAccount } from "../../shared/contracts/user-profile";
import { formatDateTime } from "../i18n/format";
import { formatMessage, useMessages } from "../i18n/messages";
import { IconMark } from "./icon-mark";
import { Row } from "./row-list";
import { ExternalLink } from "./target-display";

/**
 * Accountsが提供した外部アカウントの一覧。
 * サービス・表示名・検証の状態、識別子、証明方法と成功日時、連携日時を表示する。
 * 区切り線だけを引き、枠は置く側が付ける。
 * 0件なら何も表示しない。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#連携情報の更新と公開
 */
export function ExternalAccountList({
  accounts,
}: Readonly<{ accounts: readonly ProfileExternalAccount[] }>) {
  const messages = useMessages();
  if (accounts.length === 0) return null;
  return (
    <ul className="divide-y divide-separator">
      {accounts.map((account, index) => (
        <Row
          // 外部アカウントは一覧の中のIDを持たないため、提供された順で区別する。
          // oxlint-disable-next-line react/no-array-index-key
          key={index}
          mark={
            <IconMark>
              <LinkIcon />
            </IconMark>
          }
          detail={
            <>
              {account.identifiers.map((identifier) => (
                <p key={JSON.stringify(identifier)} className="wrap-anywhere">
                  {identifier.type === "url" ? (
                    <ExternalLink href={identifier.url} />
                  ) : identifier.type === "provider_account" ? (
                    `${identifier.provider}: ${identifier.accountId}`
                  ) : (
                    `${identifier.provider}: @${identifier.username}`
                  )}
                </p>
              ))}
              {account.verifications.map((verification) => (
                <p key={verification.method}>
                  {formatMessage(messages.userProfile.verification, {
                    method: messages.userProfile.verificationMethods[verification.method],
                    verifiedAt:
                      verification.verifiedAt === null
                        ? "-"
                        : formatDateTime(verification.verifiedAt),
                  })}
                </p>
              ))}
              {account.linkedAt !== null && (
                <p>
                  {formatMessage(messages.userProfile.linkedAt, {
                    linkedAt: formatDateTime(account.linkedAt),
                  })}
                </p>
              )}
            </>
          }
          end={
            <Chip
              size="sm"
              className={account.verificationStatus === "verified" ? "" : "text-muted"}
            >
              {messages.userProfile.verificationStatus[account.verificationStatus]}
            </Chip>
          }
        >
          {account.displayName !== null && (
            <span className="font-semibold">{account.displayName}</span>
          )}
          <span className={account.displayName === null ? "font-semibold" : "text-muted"}>
            {account.service ?? messages.userProfile.unknownService}
          </span>
        </Row>
      ))}
    </ul>
  );
}
