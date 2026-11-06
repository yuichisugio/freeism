import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import type * as v from "valibot";

import type { OAuthClient } from "../../../shared/contracts/oauth-clients";
import type { SuccessBody } from "../../../shared/contracts/success-body";
import { OAUTH_CLIENT_LIMIT_PER_USER } from "../../../shared/schemas/oauth-client";
import { requestApi } from "../../api/api-client";
import type { SessionUser } from "../../auth/session-user";
import { CompletionNotice } from "../../components/confirmation-panel";
import { CopyButton } from "../../components/copy-button";
import { TextFormField } from "../../components/form-fields";
import { LoadState } from "../../components/load-state";
import {
  REGISTRATION_DEFAULTS,
  registrationFormSchema,
} from "../../components/oauth-client-fields";
import { OAuthClientManagement } from "../../components/oauth-client-management";
import { PageNavigation } from "../../components/page-navigation";
import { ProblemMessage } from "../../components/problem-message";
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
 * Pointsと連携するアプリを、OAuthクライアントとして登録し、管理しているクライアントの更新・一時停止・再開・削除・管理者・お知らせを扱う。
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
          <p>{messages.developer.description}</p>
          <Registration />
          <ManagedClients user={user} />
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
        <p className="text-sm">
          {formatMessage(messages.developer.limitNotice, { limit: OAUTH_CLIENT_LIMIT_PER_USER })}
        </p>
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
        <div>
          <Button type="submit" isPending={register.isPending}>
            {messages.developer.register}
          </Button>
        </div>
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
        empty={<p className="text-sm">{messages.developer.empty}</p>}
      >
        {({ data, meta }) => (
          <>
            <ul className="flex flex-col gap-4">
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
 * アプリ情報（名前・紹介URL・説明文）と接続情報（Client ID・リダイレクトURL・公開鍵の`kid`）を表示する。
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
      className="flex flex-col gap-2 rounded-lg border border-separator p-3"
    >
      <h3 id={headingId} className="font-bold">
        {client.name}
      </h3>
      <FieldList
        fields={[
          [
            messages.developer.clientId,
            <span key="clientId" className="flex flex-wrap items-center gap-2">
              <code>{client.clientId}</code>
              <CopyButton value={client.clientId} label={messages.developer.copyClientId} />
            </span>,
          ],
          [messages.targets.status, messages.developer.statuses[client.status]],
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
          [messages.developer.keyIds, keyIds.join(messages.common.listSeparator)],
          [messages.targets.createdAt, formatDateTime(client.createdAt)],
          [messages.targets.updatedAt, formatDateTime(client.updatedAt)],
        ]}
      />
      <OAuthClientManagement client={client} user={user} onDeleted={onDeleted} onLeft={onLeft} />
    </article>
  );
}
