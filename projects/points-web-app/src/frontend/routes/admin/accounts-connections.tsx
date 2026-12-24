import { valibotResolver } from "@hookform/resolvers/valibot";
import { Button, Chip } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, linkOptions } from "@tanstack/react-router";
import { Link2 } from "lucide-react";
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
import { CompletionNotice, FormActions } from "../../components/confirmation-panel";
import { CopyButton } from "../../components/copy-button";
import { TextFormField } from "../../components/form-fields";
import { IconMark } from "../../components/icon-mark";
import { LoadState } from "../../components/load-state";
import { FieldPair, FieldPanel } from "../../components/manage/target-fields";
import { PageLayout } from "../../components/page-layout";
import { PageNavigation } from "../../components/page-navigation";
import { PermissionDenied } from "../../components/permission-denied";
import { ProblemMessage } from "../../components/problem-message";
import { EmptyNotice } from "../../components/row-list";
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
 * 接続先の一覧でAccountsへ登録する情報を示し、発行されたClient IDで有効にする。
 * 接続先の追加は、一覧の下に置く。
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
        <PageLayout
          width="narrow"
          title={messages.pageTitles.adminAccountsConnections}
          back={{
            link: linkOptions({ to: "/settings/managed" }),
            label: messages.pageTitles.managed,
          }}
        >
          {isAppAdmin(user) ? (
            <>
              <Connections />
              <CreateConnection />
            </>
          ) : (
            <PermissionDenied />
          )}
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
        <FieldPanel>
          <FieldPair>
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
          </FieldPair>
          {create.isError && (
            <ProblemMessage
              error={create.error}
              fieldLabels={{ origin: labels.origin, displayName: labels.displayName }}
            />
          )}
          <FormActions>
            <Button type="submit" isPending={create.isPending}>
              {labels.create}
            </Button>
          </FormActions>
        </FieldPanel>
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
    <LoadState
      query={connections}
      isEmpty={({ data }) => data.length === 0}
      empty={<EmptyNotice>{messages.accountsConnectionsAdmin.empty}</EmptyNotice>}
    >
      {({ data, meta }) => (
        <div className="flex flex-col gap-2.5">
          <ul className="flex flex-col gap-3">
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
        </div>
      )}
    </LoadState>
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
  const isPendingRegistration = connection.status === "PENDING_CLIENT_REGISTRATION";
  const jwks = JSON.stringify(registration?.jwks);
  return (
    <article
      aria-labelledby={headingId}
      className="divide-y divide-separator rounded-3xl border border-border bg-surface *:p-4.5"
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <IconMark>
            <Link2 />
          </IconMark>
          <div className="mr-auto min-w-0 wrap-anywhere">
            <h2 id={headingId} className="font-semibold">
              {connection.displayName}
            </h2>
            <p className="text-[13px] text-muted">{connection.origin}</p>
          </div>
          <Chip size="sm" color={isPendingRegistration ? "warning" : "default"}>
            {labels.statuses[connection.status]}
          </Chip>
        </div>
        {notice !== null && <CompletionNotice title={labels[notice]} />}
        <FieldList
          fields={[
            [labels.clientId, connection.clientId],
            [messages.targets.createdAt, formatDateTime(connection.createdAt)],
            [messages.targets.updatedAt, formatDateTime(connection.updatedAt)],
          ]}
        />
      </div>
      {registration !== null && (
        <section className="flex flex-col gap-3">
          <h3 className="font-semibold">{labels.registration}</h3>
          <p className="text-[13px] text-muted">{labels.registrationDescription}</p>
          <FieldList
            fields={[
              [labels.applicationName, registration.applicationName],
              [labels.applicationUrl, registration.applicationUrl],
              [
                labels.redirectUri,
                <span key="redirectUri" className="flex flex-wrap items-center gap-x-2 md:-my-1.25">
                  <span className="wrap-anywhere">{registration.redirectUri}</span>
                  <CopyButton value={registration.redirectUri} label={messages.copy.url} />
                </span>,
              ],
              [
                labels.jwks,
                <span key="jwks" className="flex flex-wrap items-center gap-x-2">
                  <code className="text-xs break-all">{jwks}</code>
                  <CopyButton value={jwks} label={labels.copyJwks} />
                </span>,
              ],
            ]}
          />
        </section>
      )}
      {(connection.status !== "WITHDRAWN" || update.isError) && (
        <div className="flex flex-col items-start gap-3">
          {isPendingRegistration && (
            <ActivationForm
              isPending={update.isPending}
              onActivate={(clientId) => {
                setNotice(null);
                update.mutate({ status: "ACTIVE", expectedVersion: connection.version, clientId });
              }}
            />
          )}
          {connection.status !== "WITHDRAWN" && (
            <ConfirmActionButton
              label={labels.withdraw}
              triggerLabel={labels.withdraw}
              title={labels.withdrawTitle}
              description={labels.withdrawDescription}
              isPending={update.isPending}
              onConfirm={() => {
                setNotice(null);
                update.mutate({ status: "WITHDRAWN", expectedVersion: connection.version });
              }}
            />
          )}
          {update.isError && (
            <ProblemMessage error={update.error} fieldLabels={{ clientId: labels.clientId }} />
          )}
        </div>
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
      className="flex w-full items-start gap-2"
      onSubmit={(event) => void form.handleSubmit(({ clientId }) => onActivate(clientId))(event)}
    >
      <TextFormField
        control={form.control}
        name="clientId"
        label={messages.accountsConnectionsAdmin.clientId}
        description={messages.accountsConnectionsAdmin.clientIdDescription}
      />
      {/* 入力欄の名前の高さだけ下げ、入力欄と横にそろえる。 */}
      <Button type="submit" isPending={isPending} className="mt-6 shrink-0">
        {messages.accountsConnectionsAdmin.activate}
      </Button>
    </form>
  );
}
