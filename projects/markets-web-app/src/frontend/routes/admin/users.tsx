import { Button, Chip, Input, Label, Tabs, TextField } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useState } from "react";
import * as v from "valibot";

import { AuthError } from "../../auth/auth-client.ts";
import { useViewerUser } from "../../auth/viewer.tsx";
import {
  type AdminUser,
  type AdminUserList,
  adminUserQuery,
  adminUsersQuery,
  type UserOperation,
  useUserOperation,
} from "../../components/admin/admin-users.ts";
import { UserOperationDialog } from "../../components/admin/user-operation-dialog.tsx";
import { Notice } from "../../components/notice.tsx";
import { PageNavigation } from "../../components/page-navigation.tsx";
import { PageHeading } from "../../components/panel.tsx";
import { EmptyMessage, QueryResult } from "../../components/query-result.tsx";
import { useDisplayName, UserLink } from "../../components/user-name.tsx";
import { useMessages } from "../../i18n/language.ts";
import { adminMessages } from "../../i18n/messages/admin-messages.ts";
import { searchChoice, searchPage } from "../../search-params.ts";

export const Route = createFileRoute("/admin/users")({
  staticData: { access: "admin" },
  validateSearch: v.object({
    tab: searchChoice(v.picklist(["admins", "banned"])),
    page: searchPage,
  }),
  component: AdminUsersScreen,
});

type SelectOperation = (operation: UserOperation) => void;

/**
 * 管理者の追加・解除と、利用者のログインの停止・再開。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#管理者とログインの停止
 */
function AdminUsersScreen() {
  const messages = useMessages(adminMessages).users;
  const { tab = "admins" } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [operation, setOperation] = useState<UserOperation | null>(null);
  const operate = useUserOperation();
  const cancel = () => {
    setOperation(null);
    // 次の確認に、前の失敗を残さない。
    if (operate.isError) operate.reset();
  };

  return (
    <div className="mx-auto max-w-190">
      <PageHeading>{messages.title}</PageHeading>
      <div className="grid gap-7">
        {operate.isSuccess && (
          <DoneNotice key={operate.submittedAt} operation={operate.variables} />
        )}
        <UserSearch onSelect={setOperation} />
        <Tabs
          onSelectionChange={(key) =>
            void navigate({
              search: { tab: key === "banned" ? key : undefined },
              resetScroll: false,
            })
          }
          selectedKey={tab}
        >
          <Tabs.ListContainer>
            <Tabs.List aria-label={messages.tabs.label}>
              <Tabs.Tab id="admins">
                {messages.tabs.admins}
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="banned">
                {messages.tabs.banned}
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
          <Tabs.Panel className="px-0" id="admins">
            <UserList list="admins" onSelect={setOperation} />
          </Tabs.Panel>
          <Tabs.Panel className="px-0" id="banned">
            <UserList list="banned" onSelect={setOperation} />
          </Tabs.Panel>
        </Tabs>
      </div>
      {operation && (
        <UserOperationDialog
          error={operate.error}
          isPending={operate.isPending}
          onCancel={cancel}
          onConfirm={(reason) =>
            operate.mutate({ ...operation, reason }, { onSuccess: () => setOperation(null) })
          }
          operation={operation}
        />
      )}
    </div>
  );
}

function DoneNotice({ operation: { type, user } }: { operation: UserOperation }) {
  const { before, after } = useMessages(adminMessages).users.operations[type].done;
  const name = useDisplayName()(user.name);
  return (
    <Notice isFocused status="success">
      <p>
        {before}
        <bdi>{name}</bdi>
        {after}
      </p>
    </Notice>
  );
}

// --------------------------------------------------

/** 利用者IDで1人を探し、管理者の追加とログインの停止を選ぶ。 */
function UserSearch({ onSelect }: { onSelect: SelectOperation }) {
  const messages = useMessages(adminMessages).users;
  const [input, setInput] = useState("");
  const [userId, setUserId] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setUserId(input.trim());
  };
  return (
    <div className="grid gap-3">
      <form className="flex items-end gap-2" onSubmit={submit}>
        <TextField fullWidth onChange={setInput} value={input}>
          <Label>{messages.userId}</Label>
          <Input autoComplete="off" />
        </TextField>
        <Button type="submit" variant="outline">
          {messages.show}
        </Button>
      </form>
      {userId && (
        <section aria-label={messages.result}>
          <FoundUser onSelect={onSelect} userId={userId} />
        </section>
      )}
    </div>
  );
}

function FoundUser({ userId, onSelect }: { userId: string; onSelect: SelectOperation }) {
  const messages = useMessages(adminMessages).users;
  const viewer = useViewerUser();
  const found = useQuery(adminUserQuery(userId));
  if (found.error instanceof AuthError && found.error.code === "USER_NOT_FOUND") {
    return <Notice status="danger">{messages.notFound}</Notice>;
  }
  return (
    <QueryResult query={found}>
      {(user) => {
        const isSelf = user.userId === viewer.userId;
        return (
          <div className="bg-surface-secondary rounded-3xl">
            <UserRow
              extraStates={[user.isAdmin && messages.admin, user.isBanned && messages.banned]}
              user={user}
            >
              {!user.isAdmin && !user.isClosed && (
                <OperationButton onSelect={onSelect} type="addAdmin" user={user} />
              )}
              {!isSelf && !user.isBanned && (
                <OperationButton onSelect={onSelect} type="ban" user={user} />
              )}
            </UserRow>
          </div>
        );
      }}
    </QueryResult>
  );
}

// --------------------------------------------------

function UserList({ list, onSelect }: { list: AdminUserList; onSelect: SelectOperation }) {
  const messages = useMessages(adminMessages).users;
  const viewer = useViewerUser();
  const { page = 1 } = Route.useSearch();
  const navigate = Route.useNavigate();
  const query = useQuery(adminUsersQuery(list, page));
  return (
    <QueryResult query={query}>
      {({ users, meta }) => (
        <>
          {users.length === 0 ? (
            <EmptyMessage>{messages.empty}</EmptyMessage>
          ) : (
            <ul
              aria-label={messages.tabs[list]}
              className="bg-surface-secondary divide-separator divide-y rounded-3xl"
            >
              {users.map((user) => (
                <li key={user.userId}>
                  <UserRow
                    note={
                      list === "banned" && (
                        <>
                          {messages.banReason}
                          <bdi>{user.banReason ?? messages.noBanReason}</bdi>
                        </>
                      )
                    }
                    user={user}
                  >
                    {list === "banned" ? (
                      <OperationButton onSelect={onSelect} type="unban" user={user} />
                    ) : (
                      user.userId !== viewer.userId && (
                        <OperationButton onSelect={onSelect} type="removeAdmin" user={user} />
                      )
                    )}
                  </UserRow>
                </li>
              ))}
            </ul>
          )}
          <PageNavigation
            meta={meta}
            onChange={(nextPage) =>
              void navigate({
                search: (previous) => ({
                  ...previous,
                  page: nextPage === 1 ? undefined : nextPage,
                }),
                resetScroll: false,
              })
            }
          />
        </>
      )}
    </QueryResult>
  );
}

/** 利用者の表示名・利用者ID・状態と、操作のボタン。 */
function UserRow({
  user,
  extraStates = [],
  note,
  children,
}: {
  user: AdminUser;
  /** 一覧の種類からは分からない状態。 */
  extraStates?: (string | false)[];
  note?: ReactNode;
  children: ReactNode;
}) {
  const messages = useMessages(adminMessages).users;
  const viewer = useViewerUser();
  const states = [
    user.userId === viewer.userId && messages.self,
    user.isClosed && messages.closed,
    ...extraStates,
  ].filter((state) => state !== false);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <div className="mr-auto min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <UserLink name={user.name} userId={user.userId} />
          {states.map((state) => (
            <Chip key={state} size="sm" variant="soft">
              {state}
            </Chip>
          ))}
        </div>
        <code className="text-muted text-[13px] wrap-anywhere">{user.userId}</code>
        {note && <p className="text-muted text-[13px] wrap-anywhere">{note}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

function OperationButton({ type, user, onSelect }: UserOperation & { onSelect: SelectOperation }) {
  const { label } = useMessages(adminMessages).users.operations[type];
  return (
    <Button
      onPress={() => onSelect({ type, user })}
      size="sm"
      variant={type === "ban" || type === "removeAdmin" ? "danger-soft" : "outline"}
    >
      {label}
    </Button>
  );
}
