import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button, Chip } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Shield } from "lucide-react";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import type * as v from "valibot";

import type { OAuthClient } from "../../../shared/contracts/oauth-clients";
import type { SuccessBody } from "../../../shared/contracts/success-body";
import { OAUTH_CLIENT_LIMIT_PER_USER } from "../../../shared/schemas/oauth-client";
import { requestApi } from "../../api/api-client";
import type { SessionUser } from "../../auth/session-user";
import { CompletionNotice, FormActions } from "../../components/confirmation-panel";
import { CopyButton } from "../../components/copy-button";
import { TextFormField } from "../../components/form-fields";
import { IconMark } from "../../components/icon-mark";
import { LoadState } from "../../components/load-state";
import { FieldPanel } from "../../components/manage/target-fields";
import {
  REGISTRATION_DEFAULTS,
  registrationFormSchema,
} from "../../components/oauth-client-fields";
import { OAuthClientManagement } from "../../components/oauth-client-management";
import { PageNavigation } from "../../components/page-navigation";
import { ProblemMessage } from "../../components/problem-message";
import { EmptyNotice } from "../../components/row-list";
import { SettingsLayout } from "../../components/settings-layout";
import { ExternalLink, FieldList, ProfileSection } from "../../components/target-display";
import { useUnsavedChanges } from "../../components/unsaved-changes";
import { formatDateTime } from "../../i18n/format";
import { formatMessage, useMessages } from "../../i18n/messages";
import { API_QUERY_KEY_ROOT } from "../../query/api-query";
import { oauthClientsQueryOptions } from "../../query/management-queries";
import { searchPageOf } from "../../search-params";

export const Route = createFileRoute("/settings/developer")({
  validateSearch: (search): { page?: number } => ({ page: searchPageOf(search.page) }),
  component: DeveloperPage,
});

/**
 * 開発者向けの画面。
 * 管理しているOAuthクライアントの更新・一時停止・再開・削除・管理者・お知らせと、連携するアプリの登録を扱う。
 * OAuthクライアントの管理はCookieセッションだけで受け付けるため、画面からだけ操作する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#開発者向けoauthクライアント管理
 * @see ./developer.test.tsx
 */
function DeveloperPage() {
  const messages = useMessages();
  return (
    <SettingsLayout title={messages.pageTitles.developer}>
      {(user) => (
        <>
          <ManagedClients user={user} />
          <Registration />
        </>
      )}
    </SettingsLayout>
  );
}

/**
 * OAuthクライアントの登録。
 * 入力をサーバーと共通の条件で検査してから送り、発行したClient IDを示す。
 * 管理できる件数（5件）の上限は、サーバーが確かめて理由を返す。
 */
function Registration() {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const [registered, setRegistered] = useState<OAuthClient | null>(null);
  const form = useForm({
    resolver: valibotResolver(registrationFormSchema),
    defaultValues: REGISTRATION_DEFAULTS,
  });
  const register = useMutation({
    mutationFn: async (body: v.InferOutput<typeof registrationFormSchema>) =>
      (await requestApi<SuccessBody<OAuthClient>>("/oauth-clients", { method: "POST", body })).data,
    onSuccess: (client) => {
      setRegistered(client);
      form.reset();
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  useUnsavedChanges(form.formState.isDirty, () => form.reset());
  return (
    <ProfileSection title={messages.developer.registerTitle}>
      <div className="text-[13px] text-muted">
        <p>{messages.developer.description}</p>
        <p>
          {formatMessage(messages.developer.limitNotice, { limit: OAUTH_CLIENT_LIMIT_PER_USER })}
        </p>
      </div>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) =>
          void form.handleSubmit((body) => {
            setRegistered(null);
            register.mutate(body);
          })(event)
        }
      >
        {registered !== null && (
          <CompletionNotice title={messages.developer.registered}>
            <span className="flex flex-col gap-1">
              <span className="flex flex-wrap items-center gap-2">
                <code>{registered.clientId}</code>
                <CopyButton value={registered.clientId} label={messages.developer.copyClientId} />
              </span>
              <span>{messages.developer.clientIdNotice}</span>
            </span>
          </CompletionNotice>
        )}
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
          <TextFormField
            control={form.control}
            name="jwks"
            label={messages.developer.jwks}
            description={messages.developer.jwksDescription}
            multiline
          />
        </FieldPanel>
        {register.isError && (
          <ProblemMessage
            error={register.error}
            fieldLabels={{
              name: messages.developer.name,
              uri: messages.developer.uri,
              description: messages.developer.appDescription,
              redirectUris: messages.developer.redirectUris,
              jwks: messages.developer.jwks,
            }}
          />
        )}
        <FormActions>
          <Button type="submit" isPending={register.isPending}>
            {messages.developer.register}
          </Button>
        </FormActions>
      </form>
    </ProfileSection>
  );
}

/**
 * 一覧から消えたクライアントの完了の案内。
 * 続けて別のクライアントで同じ操作をしても案内を作り直して読み上げるよう、`clientId`を持つ。
 */
type ClientNotice = { kind: "deleted" | "left"; clientId: string };

/**
 * 管理しているOAuthクライアントの一覧。
 * 登録の新しい順に20件ずつ、アプリ情報・接続情報・利用状態を表示し、1件ずつ管理を開ける。
 * 削除したクライアントと、自分が管理者から抜けたクライアントは一覧から消えることがあるため、一覧の上で完了を案内する。
 */
function ManagedClients({ user }: Readonly<{ user: SessionUser }>) {
  const messages = useMessages();
  const { page = 1 } = Route.useSearch();
  const navigate = Route.useNavigate();
  const clients = useQuery(oauthClientsQueryOptions(page));
  const [notice, setNotice] = useState<ClientNotice | null>(null);
  return (
    <ProfileSection title={messages.developer.listTitle}>
      {notice !== null && (
        <CompletionNotice
          key={`${notice.kind}-${notice.clientId}`}
          title={messages.developer[notice.kind]}
        />
      )}
      <LoadState
        query={clients}
        isEmpty={({ data }) => data.length === 0}
        empty={<EmptyNotice>{messages.developer.empty}</EmptyNotice>}
      >
        {({ data, meta }) => (
          <>
            <ul className="flex flex-col gap-3">
              {data.map((client) => (
                <li key={client.clientId}>
                  <ClientCard
                    client={client}
                    user={user}
                    onDeleted={() => setNotice({ kind: "deleted", clientId: client.clientId })}
                    onLeft={() => setNotice({ kind: "left", clientId: client.clientId })}
                  />
                </li>
              ))}
            </ul>
            <PageNavigation
              meta={meta}
              onChange={(next) =>
                void navigate({
                  search: { page: next === 1 ? undefined : next },
                  resetScroll: false,
                })
              }
            />
          </>
        )}
      </LoadState>
    </ProfileSection>
  );
}

/**
 * 1件のOAuthクライアントの表示と管理。
 * アプリ情報（名前・紹介URL・説明文）と接続情報（Client ID・リダイレクトURL・公開鍵の`kid`）と利用状態を表示する。
 */
function ClientCard({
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
  const headingId = useId();
  const keyIds = client.jwks.keys.flatMap((key) => (typeof key.kid === "string" ? [key.kid] : []));
  return (
    <article
      aria-labelledby={headingId}
      className="divide-y divide-separator rounded-3xl border border-border bg-surface"
    >
      <div className="flex flex-col gap-4 p-4.5">
        <div className="flex items-center gap-3">
          <IconMark>
            <Shield />
          </IconMark>
          <h3 id={headingId} className="mr-auto min-w-0 font-semibold wrap-anywhere">
            {client.name}
          </h3>
          <Chip size="sm" color={client.status === "ACTIVE" ? "default" : "warning"}>
            {messages.developer.statuses[client.status]}
          </Chip>
        </div>
        <FieldList
          fields={[
            [
              messages.developer.clientId,
              <span key="clientId" className="flex flex-wrap items-center gap-x-2 md:-my-1.25">
                <span className="wrap-anywhere">{client.clientId}</span>
                <CopyButton value={client.clientId} label={messages.developer.copyClientId} />
              </span>,
            ],
            [
              messages.developer.uri,
              client.uri === null ? null : <ExternalLink key="uri" href={client.uri} />,
            ],
            [messages.developer.appDescription, client.description],
            [
              messages.developer.redirectUris,
              <ul key="redirectUris">
                {client.redirectUris.map((uri) => (
                  <li key={uri} className="break-all">
                    {uri}
                  </li>
                ))}
              </ul>,
            ],
            [
              messages.developer.keyIds,
              <span key="keyIds">
                <span className="wrap-anywhere">{keyIds.join(messages.common.listSeparator)}</span>
                <span className="block text-[13px] text-muted">
                  {messages.developer.jwksNotice}
                </span>
              </span>,
            ],
            [messages.targets.createdAt, formatDateTime(client.createdAt)],
            [messages.targets.updatedAt, formatDateTime(client.updatedAt)],
          ]}
        />
      </div>
      <OAuthClientManagement client={client} user={user} onDeleted={onDeleted} onLeft={onLeft} />
    </article>
  );
}
