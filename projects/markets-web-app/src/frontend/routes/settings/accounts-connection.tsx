import { Button } from "@heroui/react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import type { AccountsConnection } from "../../../shared/contracts/accounts-connections.ts";
import { ACCOUNTS_PROVIDER_ID } from "../../../shared/contracts/auth.ts";
import { apiPath } from "../../api/api-client.ts";
import { authClient, callAuth } from "../../auth/auth-client.ts";
import { ConfirmDialog } from "../../components/confirm-dialog.tsx";
import { DateTime } from "../../components/date-time.tsx";
import { FailureNotice } from "../../components/failure-notice.tsx";
import { Notice } from "../../components/notice.tsx";
import { useOneTimeSearch } from "../../components/one-time-search.ts";
import { Panel, Section, SummaryList } from "../../components/panel.tsx";
import { EmptyMessage, QueryResult } from "../../components/query-result.tsx";
import { BulletList } from "../../components/settings/bullet-list.tsx";
import {
  LinkResult,
  linkResultSearchSchema,
  useStartLink,
} from "../../components/settings/link-account.tsx";
import { SettingsPage } from "../../components/settings/settings-layout.tsx";
import { useMessages } from "../../i18n/language.ts";
import { settingsMessages } from "../../i18n/messages/settings-messages.ts";
import { useApiMutation } from "../../query/api-mutation.ts";
import { API_QUERY_KEY, dataQuery } from "../../query/api-query.ts";

export const Route = createFileRoute("/settings/accounts-connection")({
  staticData: { access: "user", navigationPath: "/settings" },
  validateSearch: linkResultSearchSchema,
  component: AccountsConnectionScreen,
});

/**
 * Accounts連携の一覧・開始・更新・解除。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#accounts連携
 */
function AccountsConnectionScreen() {
  const { pages, accounts: messages, unlink: unlinkLabel } = useMessages(settingsMessages);
  const search = useOneTimeSearch(Route.useSearch());
  const connections = useQuery(
    dataQuery<AccountsConnection[]>("session", "/me/accounts-connections"),
  );
  const link = useStartLink("/settings/accounts-connection");
  const refresh = useRefreshAll();
  const unlink = useUnlink();
  const [unlinkTarget, setUnlinkTarget] = useState<AccountsConnection | null>(null);

  // 連携から戻ったら、本人の外部アカウントを1回だけ取得する。
  const hasRefreshed = useRef(false);
  const { mutate: refreshAll } = refresh;
  useEffect(() => {
    if (!search.linkResult || !connections.data || hasRefreshed.current) return;
    hasRefreshed.current = true;
    refreshAll(connections.data);
  }, [search.linkResult, connections.data, refreshAll]);

  return (
    <SettingsPage title={pages.accounts}>
      {/* 次の操作を始めたら、前の結果は表示しない。 */}
      {link.isIdle && unlink.isIdle && (
        <LinkResult
          linkedMessage={messages.linked}
          linkedToOtherMessage={messages.linkedToOther}
          result={search}
        />
      )}
      {link.error && <FailureNotice error={link.error} />}
      {unlink.isSuccess && (
        <Notice isFocused status="success">
          {messages.unlinked}
        </Notice>
      )}
      {unlink.error && <FailureNotice error={unlink.error} />}
      <QueryResult query={connections}>
        {(items) =>
          items.length === 0 ? (
            <EmptyMessage>{messages.empty}</EmptyMessage>
          ) : (
            <div className="grid gap-3">
              {items.map((connection) => (
                <ConnectionCard
                  connection={connection}
                  key={connection.accountsConnectionId}
                  onUnlink={() => setUnlinkTarget(connection)}
                  refreshError={refresh.data?.get(connection.accountsConnectionId)}
                />
              ))}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-muted flex-1 basis-60 text-[13px]">{messages.keptNote}</p>
                <Button
                  isPending={refresh.isPending}
                  onPress={() => refresh.mutate(items)}
                  variant="outline"
                >
                  <RefreshCw aria-hidden="true" />
                  {messages.refresh}
                </Button>
              </div>
              {refresh.data?.size === 0 && (
                <Notice isAlert status="success">
                  {messages.refreshed}
                </Notice>
              )}
            </div>
          )
        }
      </QueryResult>
      <Section title={messages.link}>
        <Panel>
          <BulletList items={messages.notes} />
          <div className="flex justify-end">
            <Button isPending={link.isPending} onPress={() => link.mutate(ACCOUNTS_PROVIDER_ID)}>
              {messages.start}
            </Button>
          </div>
        </Panel>
      </Section>
      <ConfirmDialog
        confirmLabel={unlinkLabel}
        isOpen={unlinkTarget !== null}
        isPending={unlink.isPending}
        onCancel={() => setUnlinkTarget(null)}
        onConfirm={() =>
          unlinkTarget && unlink.mutate(unlinkTarget, { onSettled: () => setUnlinkTarget(null) })
        }
        title={messages.unlinkTitle}
      >
        {unlinkTarget && (
          <SummaryList
            items={[
              { term: messages.accountsUserId, detail: <code>{unlinkTarget.accountsUserId}</code> },
            ]}
          />
        )}
        <p>{messages.unlinkDescription}</p>
      </ConfirmDialog>
    </SettingsPage>
  );
}

/** 本人のすべての連携を更新する。結果は、失敗した連携のIDと原因とする。 */
function useRefreshAll() {
  const { mutateAsync } = useApiMutation<string, AccountsConnection>((connectionId) => ({
    method: "POST",
    path: apiPath`/me/accounts-connections/${connectionId}/refreshes`,
    body: {},
  }));
  return useMutation({
    mutationFn: async (connections: AccountsConnection[]) => {
      const failures = new Map<string, Error>();
      await Promise.all(
        connections.map(({ accountsConnectionId }) =>
          mutateAsync(accountsConnectionId).catch((error: Error) =>
            failures.set(accountsConnectionId, error),
          ),
        ),
      );
      return failures;
    },
  });
}

/** 連携の解除。連携の行のIDで、Better Authの標準の解除を呼ぶ。 */
function useUnlink() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ accountsConnectionId }: AccountsConnection) =>
      callAuth(authClient.unlinkAccount({ accountId: accountsConnectionId })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: [API_QUERY_KEY] }),
  });
}

// --------------------------------------------------

/** 連携したAccountsユーザーと、取得済みの外部アカウント。 */
function ConnectionCard({
  connection: { accountsUserId, verifiedAccounts },
  refreshError,
  onUnlink,
}: {
  connection: AccountsConnection;
  refreshError: Error | undefined;
  onUnlink: () => void;
}) {
  const { accounts: messages, unlink } = useMessages(settingsMessages);
  const headingId = useId();
  return (
    <article aria-labelledby={headingId}>
      <Panel>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="mr-auto text-base wrap-anywhere" id={headingId}>
            <span className="text-muted block text-[13px] font-normal">
              {messages.accountsUserId}
            </span>
            <code>{accountsUserId}</code>
          </h2>
          <Button onPress={onUnlink} size="sm" variant="danger-soft">
            {unlink}
          </Button>
        </div>
        {refreshError && <FailureNotice error={refreshError} />}
        {verifiedAccounts && verifiedAccounts.length > 0 ? (
          <ul className="divide-separator divide-y">
            {verifiedAccounts.map(({ service, accountName, url, verifiedAt }, index) => (
              // 同じサービスと名前の組が並ぶことがあり、行の状態もないため、順番で見分ける。
              // oxlint-disable-next-line react/no-array-index-key
              <li className="py-2.5" key={index}>
                <p className="flex flex-wrap gap-x-2">
                  <span className="font-semibold">{service ?? messages.unknownService}</span>
                  <span className="wrap-anywhere">{accountName ?? url ?? messages.unnamed}</span>
                </p>
                <p className="text-muted text-[13px]">
                  {messages.verifiedAt} <DateTime value={verifiedAt} />
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted">
            {verifiedAccounts ? messages.noAccounts : messages.notFetched}
          </p>
        )}
      </Panel>
    </article>
  );
}
