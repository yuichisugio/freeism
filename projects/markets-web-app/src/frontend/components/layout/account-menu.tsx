import { Button, Description, Dropdown, Label, Separator, Spinner } from "@heroui/react";
import { BadgeCheck, Bell, LogOut, Plus, Settings, ShieldAlert, Users } from "lucide-react";

import { useAccountActions } from "../../auth/account-actions.tsx";
import { useAccounts } from "../../auth/accounts.ts";
import { useLogin } from "../../auth/login-modal.tsx";
import type { ViewerUser } from "../../auth/viewer.tsx";
import { useMessages } from "../../i18n/language.ts";
import { authMessages } from "../../i18n/messages/auth-messages.ts";
import { commonMessages } from "../../i18n/messages/common-messages.ts";
import { layoutMessages } from "../../i18n/messages/layout-messages.ts";
import { IdentityMark } from "../identity-mark.tsx";
import { useDisplayName } from "../user-name.tsx";

/** 表示名のボタンと、アカウントのメニュー。`onLeave`は、ほかの画面を開くときに呼ぶ。 */
export function AccountMenu({
  user,
  className,
  onLeave,
}: {
  user: ViewerUser;
  className?: string;
  onLeave?: () => void;
}) {
  const messages = useMessages(authMessages).accounts;
  const name = useDisplayName()(user.name);
  return (
    <Dropdown>
      <Button aria-label={messages.menu(name)} className={className} variant="ghost">
        <IdentityMark id={user.userId} name={name} size="sm" />
        <span className="truncate">{name}</span>
      </Button>
      <Dropdown.Popover className="w-72" placement="bottom end">
        <AccountMenuItems onLeave={onLeave} user={user} />
      </Dropdown.Popover>
    </Dropdown>
  );
}

// --------------------------------------------------

function AccountMenuItems({ user, onLeave }: { user: ViewerUser; onLeave?: () => void }) {
  const messages = useMessages(authMessages).accounts;
  const layout = useMessages(layoutMessages);
  const { loading } = useMessages(commonMessages);
  const displayName = useDisplayName();
  const accounts = useAccounts();
  const actions = useAccountActions();
  const openLogin = useLogin();
  const links = [
    { href: "/claims/verify", label: layout.claimVerification, Icon: BadgeCheck },
    { href: "/settings", label: layout.settings, Icon: Settings },
    ...(user.isAppAdmin
      ? [
          { href: "/admin/users", label: messages.adminUsers, Icon: ShieldAlert },
          { href: "/admin/announcements", label: messages.adminAnnouncements, Icon: Bell },
        ]
      : []),
  ];
  const current = accounts.data?.find(({ isCurrent }) => isCurrent);

  return (
    <Dropdown.Menu
      aria-label={messages.menu(displayName(user.name))}
      disabledKeys={current ? [] : ["log-out"]}
    >
      <Dropdown.Section
        aria-label={messages.list}
        selectedKeys={[user.userId]}
        selectionMode="single"
      >
        {(accounts.data ?? [user]).map((account) => (
          <Dropdown.Item
            id={account.userId}
            key={account.userId}
            onAction={() => {
              if ("isCurrent" in account && !account.isCurrent) actions.switchTo(account);
            }}
            textValue={displayName(account.name)}
          >
            <IdentityMark id={account.userId} name={displayName(account.name)} size="sm" />
            <span className="grid min-w-0 flex-1">
              <Label className="truncate">{displayName(account.name)}</Label>
              <Description className="font-mono text-xs wrap-anywhere">
                {account.userId}
              </Description>
            </span>
            <Dropdown.ItemIndicator />
          </Dropdown.Item>
        ))}
      </Dropdown.Section>
      {accounts.isPending && (
        <Dropdown.Item id="loading" isDisabled textValue={loading}>
          <Spinner aria-label={loading} size="sm" />
        </Dropdown.Item>
      )}
      <Separator />
      {links.map(({ href, label, Icon }) => (
        <Dropdown.Item href={href} id={href} key={href} onAction={onLeave} textValue={label}>
          <Icon aria-hidden="true" className="text-muted size-4 shrink-0" />
          <Label>{label}</Label>
        </Dropdown.Item>
      ))}
      <Separator />
      <Dropdown.Item
        id="add"
        onAction={() => openLogin({ isAddingAccount: true })}
        textValue={messages.add}
      >
        <Plus aria-hidden="true" className="text-muted size-4 shrink-0" />
        <Label>{messages.add}</Label>
      </Dropdown.Item>
      <Dropdown.Item
        href="/account/select"
        id="open-list"
        onAction={onLeave}
        textValue={messages.openList}
      >
        <Users aria-hidden="true" className="text-muted size-4 shrink-0" />
        <Label>{messages.openList}</Label>
      </Dropdown.Item>
      <Separator />
      <Dropdown.Item
        id="log-out"
        onAction={() => {
          if (current) actions.logOut(current);
        }}
        textValue={messages.logOut}
      >
        <LogOut aria-hidden="true" className="text-muted size-4 shrink-0" />
        <Label>{messages.logOut}</Label>
      </Dropdown.Item>
      <Dropdown.Item
        id="log-out-all"
        onAction={actions.logOutAll}
        textValue={messages.logOutAll}
        variant="danger"
      >
        <LogOut aria-hidden="true" className="size-4 shrink-0" />
        <Label>{messages.logOutAll}</Label>
      </Dropdown.Item>
    </Dropdown.Menu>
  );
}
