import { Alert, Button, CloseButton, Description, Dropdown, Label } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChevronsUpDown } from "lucide-react";

import { MAXIMUM_ACCOUNTS } from "../../shared/contracts/auth";
import { deviceAccountsQueryOptions, useAccountActions } from "../auth/accounts";
import type { SessionUser } from "../auth/session-user";
import { displayUserName } from "../i18n/display-names";
import { formatMessage, useMessages } from "../i18n/messages";
import { useOpenLogin } from "./login-dialog";
import { TargetMark } from "./target-mark";

/**
 * 操作の項目のID。
 * アカウントの項目は、`switch:`にセッションのトークンを続ける。
 */
const ADD_ACCOUNT = "add-account";
const ACCOUNT_LIST = "account-list";
const SIGN_OUT_CURRENT = "sign-out-current";
const SIGN_OUT_ALL = "sign-out-all";
const SWITCH_PREFIX = "switch:";

/**
 * サイドバーの、現在の表示名とアカウントのメニュー。
 * ログイン中のアカウントの一覧（名前順・同名はユーザーID順）、切替、追加、ログアウトを置く。
 * 現在のアカウントは、React Ariaの単一選択の区画の選択中の項目として表し、支援技術にも伝える。
 * 選択は表示だけとし、切替は項目の操作で行う。
 * 10件に達したら追加を止めて、ログアウトを案内する。
 * 切替先のログインが期限切れなら一覧から外して再ログインを案内し、通信の失敗などで操作できなければ失敗を案内する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#複数のpointsアカウントの切り替え
 * @see ./account-menu.test.tsx
 */
export function AccountMenu({ user }: Readonly<{ user: SessionUser }>) {
  const messages = useMessages();
  const navigate = useNavigate();
  const openLogin = useOpenLogin();
  const accounts = useQuery(deviceAccountsQueryOptions).data ?? [];
  const { switchAccount, signOutAccount, signOutAll, notice, dismissNotice } = useAccountActions();
  const isLimitReached = accounts.length >= MAXIMUM_ACCOUNTS;
  const currentAccount = accounts.find(({ userId }) => userId === user.id);
  const userName = displayUserName(user.name, messages);

  /**
   * 選んだ項目の操作を行う。
   */
  const onAction = (key: string | number) => {
    const id = String(key);
    if (id === ADD_ACCOUNT) return openLogin("addAccount");
    if (id === ACCOUNT_LIST) return void navigate({ to: "/account/select" });
    if (id === SIGN_OUT_ALL) return void signOutAll();
    if (id === SIGN_OUT_CURRENT) {
      return currentAccount && void signOutAccount(currentAccount, user.id);
    }
    const account = accounts.find(({ sessionToken }) => `${SWITCH_PREFIX}${sessionToken}` === id);
    if (account && account.userId !== user.id) void switchAccount(account);
  };

  return (
    <>
      {notice !== null && (
        <Alert status={notice === "expired" ? "warning" : "danger"} role="alert" className="mb-1.5">
          <Alert.Indicator />
          <Alert.Content>
            <Alert.Title>{messages.accounts[notice]}</Alert.Title>
          </Alert.Content>
          <CloseButton aria-label={messages.common.close} onPress={dismissNotice} />
        </Alert>
      )}
      <Dropdown>
        <Button
          fullWidth
          size="lg"
          variant="ghost"
          aria-label={`${messages.header.accountMenu}: ${userName}`}
          className="justify-start text-sm font-normal"
        >
          <TargetMark type="user" id={user.id} name={userName} size="sm" />
          <span className="truncate">{userName}</span>
          <ChevronsUpDown aria-hidden="true" className="ml-auto text-muted" />
        </Button>
        <Dropdown.Popover placement="top start">
          <Dropdown.Menu
            aria-label={messages.header.accountMenu}
            disabledKeys={isLimitReached ? [ADD_ACCOUNT] : []}
            onAction={onAction}
          >
            <Dropdown.Section
              aria-label={messages.accounts.signedIn}
              selectionMode="single"
              selectedKeys={
                currentAccount ? [`${SWITCH_PREFIX}${currentAccount.sessionToken}`] : []
              }
            >
              {accounts.map((account) => (
                <Dropdown.Item
                  key={account.sessionToken}
                  id={`${SWITCH_PREFIX}${account.sessionToken}`}
                  textValue={displayUserName(account.name, messages)}
                >
                  <Dropdown.ItemIndicator />
                  <div className="flex flex-col">
                    <Label>{displayUserName(account.name, messages)}</Label>
                    <Description>
                      {formatMessage(messages.accounts.userId, { userId: account.userId })}
                    </Description>
                  </div>
                </Dropdown.Item>
              ))}
            </Dropdown.Section>
            <Dropdown.Section>
              <Dropdown.Item id={ADD_ACCOUNT} textValue={messages.accounts.add}>
                <div className="flex flex-col">
                  <Label>{messages.accounts.add}</Label>
                  {isLimitReached && <Description>{messages.accounts.limitReached}</Description>}
                </div>
              </Dropdown.Item>
              <Dropdown.Item id={ACCOUNT_LIST} textValue={messages.accounts.list}>
                <Label>{messages.accounts.list}</Label>
              </Dropdown.Item>
              <Dropdown.Item id={SIGN_OUT_CURRENT} textValue={messages.accounts.signOutCurrent}>
                <Label>{messages.accounts.signOutCurrent}</Label>
              </Dropdown.Item>
              <Dropdown.Item
                id={SIGN_OUT_ALL}
                textValue={messages.accounts.signOutAll}
                variant="danger"
              >
                <Label>{messages.accounts.signOutAll}</Label>
              </Dropdown.Item>
            </Dropdown.Section>
          </Dropdown.Menu>
        </Dropdown.Popover>
      </Dropdown>
    </>
  );
}
