import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button, buttonVariants, Disclosure, Tabs } from "@heroui/react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";

import type { OAuthClient } from "../../shared/contracts/oauth-clients";
import type { SuccessBody } from "../../shared/contracts/success-body";
import { requestApi } from "../api/api-client";
import type { SessionUser } from "../auth/session-user";
import { formatMessage, useMessages } from "../i18n/messages";
import { API_QUERY_KEY_ROOT } from "../query/api-query";
import { AnnouncementsPanel } from "./announcements";
import { ConfirmActionButton } from "./confirm-action-button";
import { CompletionNotice, FormActions } from "./confirmation-panel";
import { TextFormField } from "./form-fields";
import { TargetAdmins } from "./manage/target-admins";
import { FieldPanel } from "./manage/target-fields";
import {
  type SettingsFormInput,
  type SettingsFormOutput,
  settingsDefaultsOf,
  settingsFormSchemaOf,
} from "./oauth-client-fields";
import { ProblemMessage } from "./problem-message";
import { Row, RowList } from "./row-list";
import { ProfileSection } from "./target-display";
import { useUnsavedChanges } from "./unsaved-changes";

/**
 * 1件のOAuthクライアントの管理のタブ。
 */
const MANAGEMENT_TABS = ["settings", "admins", "announcements"] as const;

/**
 * 1件のOAuthクライアントの管理。
 * 開閉できる区画とし、開くと設定・管理者・お知らせのタブを表示する。
 * 区画の中身は初めて開いたときに描き、閉じたクライアントのお知らせの取得と送信の再開を始めない。
 * タブはURLに書かない画面の中の切替のため、一度開いた後は閉じても描いたままにし、設定とお知らせのタブは選んでいない間も描いて入力を残す。
 * 選んでいないタブは`data-inert`で見た目からも隠す。
 * 削除したら`onDeleted`、自分が管理者から抜けたら`onLeft`を呼び、一覧の画面で完了を案内する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 * @see ../routes/settings/developer.test.tsx
 */
export function OAuthClientManagement({
  client,
  user,
  onDeleted,
  onLeft,
}: Readonly<{
  client: OAuthClient;
  user: SessionUser;
  onDeleted: () => void;
  onLeft: () => void;
}>) {
  const messages = useMessages();
  const [hasOpened, setHasOpened] = useState(false);
  const [announcementPage, setAnnouncementPage] = useState(1);
  const path = `/oauth-clients/${encodeURIComponent(client.clientId)}`;
  return (
    <Disclosure
      className="px-4.5 py-2.5"
      onExpandedChange={(isExpanded) => {
        if (isExpanded) setHasOpened(true);
      }}
    >
      <Disclosure.Heading>
        <Disclosure.Trigger
          className={buttonVariants({ variant: "ghost", size: "sm", className: "-ml-2.5" })}
        >
          {formatMessage(messages.developer.manage, { name: client.name })}
          <Disclosure.Indicator />
        </Disclosure.Trigger>
      </Disclosure.Heading>
      <Disclosure.Content>
        <Disclosure.Body className="-mx-2">
          {hasOpened && (
            <Tabs variant="secondary" defaultSelectedKey="settings">
              <Tabs.ListContainer>
                <Tabs.List
                  aria-label={formatMessage(messages.developer.manage, { name: client.name })}
                >
                  {MANAGEMENT_TABS.map((tab) => (
                    <Tabs.Tab key={tab} id={tab}>
                      {messages.developer.tabs[tab]}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  ))}
                </Tabs.List>
              </Tabs.ListContainer>
              <Tabs.Panel
                id="settings"
                shouldForceMount
                className="flex flex-col gap-7 data-inert:hidden"
              >
                <ClientSettings client={client} user={user} path={path} onDeleted={onDeleted} />
              </Tabs.Panel>
              <Tabs.Panel id="admins" className="flex flex-col gap-3">
                <TargetAdmins
                  path={path}
                  admins={client.admins.map((admin) => ({ hidden: false, ...admin }))}
                  userId={user.id}
                  onLeft={onLeft}
                />
              </Tabs.Panel>
              <Tabs.Panel id="announcements" shouldForceMount className="data-inert:hidden">
                <AnnouncementsPanel
                  userId={user.id}
                  target={{ targetType: "OAUTH_CLIENT", targetId: client.clientId }}
                  page={announcementPage}
                  onPageChange={setAnnouncementPage}
                />
              </Tabs.Panel>
            </Tabs>
          )}
        </Disclosure.Body>
      </Disclosure.Content>
    </Disclosure>
  );
}

/**
 * クライアントの設定の操作。
 * 所属する管理者は、アプリ情報とリダイレクトURLを更新できる。
 * 所属していない全体管理者は、利用状態の変更と削除だけを行える。
 * 公開鍵は、クライアント自身が標準の`rotate-keys`で更新する。
 */
function ClientSettings({
  client,
  user,
  path,
  onDeleted,
}: Readonly<{ client: OAuthClient; user: SessionUser; path: string; onDeleted: () => void }>) {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const isMember = client.admins.some((admin) => admin.userId === user.id);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const changeStatus = useMutation({
    mutationFn: (status: OAuthClient["status"]) =>
      requestApi<SuccessBody<OAuthClient>>(path, { method: "PATCH", body: { status } }),
    onSuccess: ({ data }) => {
      setStatusNotice(
        data.status === "INACTIVE" ? messages.developer.paused : messages.developer.resumed,
      );
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  const remove = useMutation({
    mutationFn: () => requestApi<void>(path, { method: "DELETE" }),
    onSuccess: () => {
      onDeleted();
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  return (
    <>
      {isMember && <ClientSettingsForm client={client} path={path} />}
      <ProfileSection title={messages.developer.usageTitle}>
        {statusNotice !== null && <CompletionNotice key={statusNotice} title={statusNotice} />}
        <RowList>
          {client.status === "ACTIVE" ? (
            <Row
              detail={messages.developer.pauseSummary}
              end={
                <ConfirmActionButton
                  label={messages.developer.pause}
                  triggerLabel={messages.developer.pause}
                  title={messages.developer.pauseTitle}
                  description={messages.developer.pauseDescription}
                  isPending={changeStatus.isPending}
                  onConfirm={() => {
                    setStatusNotice(null);
                    changeStatus.mutate("INACTIVE");
                  }}
                />
              }
            >
              <span className="font-semibold">{messages.developer.pauseShort}</span>
            </Row>
          ) : (
            <Row
              end={
                <Button
                  variant="outline"
                  size="sm"
                  isPending={changeStatus.isPending}
                  onPress={() => {
                    setStatusNotice(null);
                    changeStatus.mutate("ACTIVE");
                  }}
                >
                  {messages.developer.resume}
                </Button>
              }
            >
              <span className="font-semibold">{messages.developer.statuses.INACTIVE}</span>
            </Row>
          )}
          <Row
            detail={messages.developer.deleteSummary}
            end={
              <ConfirmActionButton
                label={messages.developer.delete}
                triggerLabel={messages.developer.delete}
                title={messages.developer.deleteTitle}
                description={messages.developer.deleteDescription}
                isPending={remove.isPending}
                onConfirm={() => remove.mutate()}
              />
            }
          >
            <span className="font-semibold">{messages.developer.deleteShort}</span>
          </Row>
        </RowList>
        {changeStatus.isError && <ProblemMessage error={changeStatus.error} />}
        {remove.isError && <ProblemMessage error={remove.error} />}
      </ProfileSection>
    </>
  );
}

/**
 * アプリ情報とリダイレクトURLの更新のフォーム。
 * 変えた項目だけを送り、何も変えていなければ送らずに伝える。
 * 保存した後は、サーバーが返した今の内容でフォームを作り直す。
 */
function ClientSettingsForm({ client, path }: Readonly<{ client: OAuthClient; path: string }>) {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<"saved" | "noChanges" | null>(null);
  const form = useForm<SettingsFormInput, unknown, SettingsFormOutput>({
    resolver: valibotResolver(settingsFormSchemaOf({ hasUri: client.uri !== null })),
    defaultValues: settingsDefaultsOf(client),
  });
  const save = useMutation({
    mutationFn: (patch: Record<string, unknown>) =>
      requestApi<SuccessBody<OAuthClient>>(path, { method: "PATCH", body: patch }),
    onSuccess: ({ data }) => {
      setNotice("saved");
      form.reset(settingsDefaultsOf(data));
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  useUnsavedChanges(form.formState.isDirty, () => form.reset());
  return (
    <form
      aria-label={formatMessage(messages.developer.settingsOf, { name: client.name })}
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          const dirty = form.formState.dirtyFields;
          const patch = {
            ...(dirty.name === true ? { name: values.name } : {}),
            ...(dirty.uri === true && values.uri !== undefined ? { uri: values.uri } : {}),
            ...(dirty.description === true ? { description: values.description ?? "" } : {}),
            ...(dirty.redirectUris === true ? { redirectUris: values.redirectUris } : {}),
          };
          if (Object.keys(patch).length === 0) {
            setNotice("noChanges");
            return;
          }
          setNotice(null);
          save.mutate(patch);
        })(event)
      }
    >
      {notice === "saved" && <CompletionNotice title={messages.form.saved} />}
      {notice === "noChanges" && <output className="block">{messages.manage.noChanges}</output>}
      <FieldPanel>
        <TextFormField control={form.control} name="name" label={messages.developer.name} />
        <TextFormField
          control={form.control}
          name="uri"
          label={messages.developer.uri}
          description={messages.developer.uriDescription}
        />
        <TextFormField
          control={form.control}
          name="description"
          label={messages.developer.appDescription}
          description={messages.developer.descriptionDescription}
          multiline
        />
        <TextFormField
          control={form.control}
          name="redirectUris"
          label={messages.developer.redirectUris}
          description={messages.developer.redirectUrisDescription}
          multiline
        />
      </FieldPanel>
      {save.isError && (
        <ProblemMessage
          error={save.error}
          fieldLabels={{
            name: messages.developer.name,
            uri: messages.developer.uri,
            description: messages.developer.appDescription,
            redirectUris: messages.developer.redirectUris,
          }}
        />
      )}
      <FormActions>
        <Button type="submit" isPending={save.isPending}>
          {messages.form.save}
        </Button>
      </FormActions>
    </form>
  );
}
