import { Chip } from "@heroui/react";
import type { ReactNode } from "react";

import type { UserProfile } from "../../../shared/contracts/users.ts";
import { useMessages } from "../../i18n/language.ts";
import { profileMessages } from "../../i18n/messages/profile-messages.ts";
import { TextLink } from "../app-link.tsx";
import { DateTime } from "../date-time.tsx";
import { EmptyMessage } from "../query-result.tsx";

/**
 * 外部アカウントの一覧。Accountsで所有を確認したものと、本人が申告したものを区別する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#プロフィール
 */
export function ExternalAccounts({
  verifiedAccounts,
  externalAccounts,
}: Pick<UserProfile, "verifiedAccounts" | "externalAccounts">) {
  const messages = useMessages(profileMessages);
  if (verifiedAccounts.length + externalAccounts.length === 0) {
    return <EmptyMessage>{messages.noAccounts}</EmptyMessage>;
  }
  return (
    <ul className="bg-surface-secondary divide-separator divide-y rounded-3xl">
      {verifiedAccounts.map(({ service, accountName, url, verifiedAt }, index) => {
        const label = accountName ?? url ?? messages.noName;
        return (
          <AccountItem
            certainty={<Chip className="bg-default-hover">{messages.verified}</Chip>}
            key={index}
            service={service ?? messages.unknownService}
          >
            {/* 利用者が外部で登録したURLのため、https以外の形式はリンクにしない。 */}
            {url?.startsWith("https://") ? (
              <TextLink href={url} rel="noreferrer nofollow" target="_blank">
                {label}
              </TextLink>
            ) : (
              <bdi>{label}</bdi>
            )}
            <p className="text-muted text-[13px]">
              <DateTime value={verifiedAt} />
            </p>
          </AccountItem>
        );
      })}
      {externalAccounts.map(({ service, accountName }) => (
        <AccountItem
          certainty={<Chip className="text-muted border bg-transparent">{messages.declared}</Chip>}
          key={service}
          service={service}
        >
          <bdi>{accountName}</bdi>
        </AccountItem>
      ))}
    </ul>
  );
}

// --------------------------------------------------

function AccountItem({
  service,
  certainty,
  children,
}: {
  service: string;
  certainty: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
      <div className="min-w-0 flex-1 basis-60 wrap-anywhere">
        <strong>
          <bdi>{service}</bdi>
        </strong>{" "}
        {children}
      </div>
      {certainty}
    </li>
  );
}
