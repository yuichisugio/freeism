import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import * as v from "valibot";

import type { AdminAccountsConnection } from "../../../shared/contracts/accounts-connections";
import type { PageBody, SuccessBody } from "../../../shared/contracts/success-body";
import {
  accountsClientIdSchema,
  accountsConnectionDisplayNameSchema,
} from "../../../shared/schemas/accounts-connection";
import { requestApi } from "../../api/api-client";
import { isAppAdmin } from "../../auth/session-user";
import { ConfirmActionButton } from "../../components/confirm-action-button";
import { CompletionNotice } from "../../components/confirmation-panel";
import { CopyButton } from "../../components/copy-button";
import { TextFormField } from "../../components/form-fields";
import { LoadState } from "../../components/load-state";
import { PageLayout } from "../../components/page-layout";
import { PageNavigation } from "../../components/page-navigation";
import { PermissionDenied } from "../../components/permission-denied";
import { ProblemMessage } from "../../components/problem-message";
import { SignInGate } from "../../components/sign-in-gate";
import { FieldList, ProfileSection } from "../../components/target-display";
import { useUnsavedChanges } from "../../components/unsaved-changes";
import { formatDateTime } from "../../i18n/format";
import { useMessages } from "../../i18n/messages";
import { API_QUERY_KEY_ROOT, apiQueryOptions } from "../../query/api-query";
import { searchPageOf } from "../../search-params";

export const Route = createFileRoute("/admin/accounts-connections")({
  validateSearch: (search): { page?: number } => ({ page: searchPageOf(search.page) }),
  component: AccountsConnectionsPage,
});

/**
 * 接続先の追加のフォームの検証。
 * originの形式は、ローカルでloopbackのHTTPを受け付けるかによるため、サーバーが検査する。
 */
const createFormSchema = v.object({
  origin: v.pipe(v.string(), v.trim(), v.nonEmpty("ACCOUNTS_CONNECTION_ORIGIN_INVALID")),
  displayName: accountsConnectionDisplayNameSchema,
});

/**
 * 有効化のフォームの検証。
 */
const activationFormSchema = v.object({ clientId: accountsClientIdSchema });

/**
 * 接続先の操作の完了の案内。
 */
type ConnectionNotice = "activated" | "withdrawn";

/**
 * 全体管理者の、接続先Accountsの管理の画面。
 * 接続先を追加し、Accountsへ登録する情報を示して、発行されたClient IDで有効にする。
 * 利用可能・登録待ちの接続先は、確認してから取り下げる。
 * 全体管理者でなければ、APIを呼ばずに権限がないことを示す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#接続先accountsの管理
 * @see ./accounts-connections.test.tsx
 */
function AccountsConnectionsPage() {
  const messages = useMessages();
  return (
    <SignInGate title={messages.pageTitles.adminAccountsConnections}>
      {(user) => (
        <PageLayout title={messages.pageTitles.adminAccountsConnections}>
          <div className="mt-4 flex flex-col gap-4">
            {isAppAdmin(user) ? (
              <>
                <p>{messages.accountsConnectionsAdmin.description}</p>
                <CreateConnection />
                <Connections />
              </>
            ) : (
              <PermissionDenied />
            )}
          </div>
        </PageLayout>
      )}
    </SignInGate>
  );
}

/**
 * 接続先の追加。
 * サーバーが接続先の公開情報を確かめ、鍵を作って登録待ちにする。
 */
function CreateConnection() {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const [created, setCreated] = useState(false);
  const form = useForm({
    resolver: valibotResolver(createFormSchema),
    defaultValues: { origin: "", displayName: "" },
  });
  const create = useMutation({
    mutationFn: (body: v.InferOutput<typeof createFormSchema>) =>
      requestApi<SuccessBody<AdminAccountsConnection>>("/admin/accounts-connections", {
        method: "POST",
        body,
      }),
    onSuccess: () => {
      setCreated(true);
      form.reset();
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  useUnsavedChanges(form.formState.isDirty, () => form.reset());
  const labels = messages.accountsConnectionsAdmin;
  return (
    <ProfileSection title={labels.createTitle}>
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) =>
          void form.handleSubmit((body) => {
            setCreated(false);
            create.mutate(body);
          })(event)
        }
      >
        {created && <CompletionNotice title={labels.created} />}
        <TextFormField
          control={form.control}
          name="origin"
          label={labels.origin}
          description={labels.originDescription}
        />
        <TextFormField
          control={form.control}
          name="displayName"
          label={labels.displayName}
          description={labels.displayNameDescription}
        />
        {create.isError && (
          <ProblemMessage
            error={create.error}
            fieldLabels={{ origin: labels.origin, displayName: labels.displayName }}
          />
        )}
        <div>
          <Button type="submit" isPending={create.isPending}>
            {labels.create}
          </Button>
        </div>
      </form>
    </ProfileSection>
  );
}

/**
 * 接続先の一覧。
 * 全体管理者には全状態の接続先を、表示名の順に20件ずつ表示する。
 */
function Connections() {
  const messages = useMessages();
  const { page = 1 } = Route.useSearch();
  const navigate = Route.useNavigate();
  const connections = useQuery(
    apiQueryOptions<PageBody<AdminAccountsConnection>>({
      path: "/accounts-connections",
      body: { page: page === 1 ? undefined : page },
      access: "session",
      keepPreviousPage: true,
    }),
  );
  return (
    <ProfileSection title={messages.accountsConnectionsAdmin.listTitle}>
      <LoadState
        query={connections}
        isEmpty={({ data }) => data.length === 0}
        empty={<p className="text-sm">{messages.accountsConnectionsAdmin.empty}</p>}
      >
        {({ data, meta }) => (
          <>
            <ul className="flex flex-col gap-4">
              {data.map((connection) => (
                <li key={connection.id}>
                  <ConnectionCard connection={connection} />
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
 * 1件の接続先の表示と操作。
 * 取り下げていない接続先には、Accountsへ登録する情報を示す。
 * 登録待ちはClient IDで有効にでき、取り下げていない接続先は取り下げられる。
 * 有効化と取り下げは、表示している`version`を`expectedVersion`として送る。
 */
function ConnectionCard({ connection }: Readonly<{ connection: AdminAccountsConnection }>) {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const headingId = useId();
  const labels = messages.accountsConnectionsAdmin;
  const [notice, setNotice] = useState<ConnectionNotice | null>(null);
  const path = `/admin/accounts-connections/${encodeURIComponent(connection.id)}`;
  const update = useMutation({
    mutationFn: (
      body:
        | { status: "ACTIVE"; expectedVersion: number; clientId: string }
        | { status: "WITHDRAWN"; expectedVersion: number },
    ) => requestApi<SuccessBody<AdminAccountsConnection>>(path, { method: "PATCH", body }),
    onSuccess: ({ data }) => {
      setNotice(data.status === "ACTIVE" ? "activated" : "withdrawn");
      void queryClient.invalidateQueries({ queryKey: API_QUERY_KEY_ROOT });
    },
  });
  const { registration } = connection;
  return (
    <article
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border border-separator p-3"
    >
      <h3 id={headingId} className="font-bold">
        {connection.displayName}
      </h3>
      {notice !== null && <CompletionNotice title={labels[notice]} />}
      <FieldList
        fields={[
          [labels.origin, connection.origin],
          [messages.targets.status, labels.statuses[connection.status]],
          [labels.clientId, connection.clientId],
          [messages.targets.createdAt, formatDateTime(connection.createdAt)],
          [messages.targets.updatedAt, formatDateTime(connection.updatedAt)],
        ]}
      />
      {registration !== null && (
        <section className="flex flex-col gap-2">
          <h4 className="font-bold">{labels.registration}</h4>
          <p className="text-sm">{labels.registrationDescription}</p>
          <FieldList
            fields={[
              [labels.applicationName, registration.applicationName],
              [labels.applicationUrl, registration.applicationUrl],
              [
                labels.redirectUri,
                <span key="redirectUri" className="flex flex-wrap items-center gap-2">
                  <span>{registration.redirectUri}</span>
                  <CopyButton value={registration.redirectUri} label={messages.copy.url} />
                </span>,
              ],
            ]}
          />
          <div className="flex flex-col gap-1 text-sm">
            <span className="font-bold">{labels.jwks}</span>
            <pre className="overflow-x-auto rounded bg-surface p-2 text-xs">
              {JSON.stringify(registration.jwks, null, 2)}
            </pre>
            <div>
              <CopyButton value={JSON.stringify(registration.jwks)} label={labels.copyJwks} />
            </div>
          </div>
        </section>
      )}
      {connection.status === "PENDING_CLIENT_REGISTRATION" && (
        <ActivationForm
          isPending={update.isPending}
          onActivate={(clientId) => {
            setNotice(null);
            update.mutate({ status: "ACTIVE", expectedVersion: connection.version, clientId });
          }}
        />
      )}
      {connection.status !== "WITHDRAWN" && (
        <div>
          <ConfirmActionButton
            label={labels.withdraw}
            title={labels.withdrawTitle}
            description={labels.withdrawDescription}
            isPending={update.isPending}
            onConfirm={() => {
              setNotice(null);
              update.mutate({ status: "WITHDRAWN", expectedVersion: connection.version });
            }}
          />
        </div>
      )}
      {update.isError && (
        <ProblemMessage error={update.error} fieldLabels={{ clientId: labels.clientId }} />
      )}
    </article>
  );
}

/**
 * 登録待ちの接続先を、Accountsが発行したClient IDで有効にするフォーム。
 */
function ActivationForm({
  isPending,
  onActivate,
}: Readonly<{ isPending: boolean; onActivate: (clientId: string) => void }>) {
  const messages = useMessages();
  const form = useForm({
    resolver: valibotResolver(activationFormSchema),
    defaultValues: { clientId: "" },
  });
  useUnsavedChanges(form.formState.isDirty, () => form.reset());
  return (
    <form
      noValidate
      className="flex flex-col gap-3"
      onSubmit={(event) => void form.handleSubmit(({ clientId }) => onActivate(clientId))(event)}
    >
      <TextFormField
        control={form.control}
        name="clientId"
        label={messages.accountsConnectionsAdmin.clientId}
        description={messages.accountsConnectionsAdmin.clientIdDescription}
      />
      <div>
        <Button type="submit" isPending={isPending}>
          {messages.accountsConnectionsAdmin.activate}
        </Button>
      </div>
    </form>
  );
}
