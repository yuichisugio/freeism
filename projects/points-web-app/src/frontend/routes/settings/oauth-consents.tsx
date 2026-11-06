import { Chip } from "@heroui/react";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { oauthAuthClient } from "../../auth/auth-client";
import { authRequest } from "../../auth/auth-request";
import { ConfirmActionButton } from "../../components/confirm-action-button";
import { CompletionNotice } from "../../components/confirmation-panel";
import { LoadState } from "../../components/load-state";
import { ProblemMessage } from "../../components/problem-message";
import { SettingsLayout } from "../../components/settings-layout";
import { FieldList } from "../../components/target-display";
import { formatDateTime } from "../../i18n/format";
import { formatMessage, useMessages } from "../../i18n/messages";

export const Route = createFileRoute("/settings/oauth-consents")({
  component: OAuthConsentsPage,
});

/**
 * 本人が外部アプリへ与えた同意の取得。
 * Better Auth標準の`getOAuthConsents`を使う。
 */
const oauthConsentsQueryOptions = queryOptions({
  queryKey: ["auth", "oauth-consents"] as const,
  queryFn: () => authRequest(oauthAuthClient.oauth2.getConsents()),
});

// --------------------------------------------------

/**
 * 許可したアプリの画面。
 * 本人が外部アプリへ与えた同意を、Client ID・許可した内容（scope）・許可した日時で一覧にする。
 * 取り消しは確認してからBetter Auth標準の`deleteOAuthConsent`で送り、そのアプリの本人のトークンも消える。
 * 同意の一覧はアプリ名を持たないため、Client IDで示す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#連携解除と外部失効
 * @see ./oauth-consents.test.tsx
 */
function OAuthConsentsPage() {
  const messages = useMessages();
  const queryClient = useQueryClient();
  const consents = useQuery(oauthConsentsQueryOptions);
  const revoke = useMutation({
    mutationFn: (id: string) => authRequest(oauthAuthClient.oauth2.deleteConsent({ id })),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: oauthConsentsQueryOptions.queryKey }),
  });
  return (
    <SettingsLayout title={messages.pageTitles.oauthConsents}>
      {() => (
        <>
          <p className="text-sm">{messages.oauthConsents.description}</p>
          {revoke.isSuccess && (
            // 取り消すたびに案内を表示し直し、消えたボタンの代わりに案内へフォーカスを移す。
            <CompletionNotice key={revoke.submittedAt} title={messages.oauthConsents.revoked} />
          )}
          {revoke.isError && <ProblemMessage error={revoke.error} />}
          <LoadState
            query={consents}
            isEmpty={(items) => items.length === 0}
            empty={<p className="text-sm">{messages.oauthConsents.empty}</p>}
          >
            {(items) => (
              <ul
                aria-label={messages.pageTitles.oauthConsents}
                className="divide-y divide-separator"
              >
                {items.map((consent) => (
                  <li key={consent.id} className="flex flex-col items-start gap-2 py-3">
                    <FieldList
                      fields={[
                        [messages.oauthConsents.clientId, consent.clientId],
                        [
                          messages.oauthConsents.scopes,
                          <span key="scopes" className="flex flex-wrap gap-1">
                            {consent.scopes.map((scope) => (
                              <Chip key={scope} size="sm">
                                {scope}
                              </Chip>
                            ))}
                          </span>,
                        ],
                        [
                          messages.oauthConsents.grantedAt,
                          formatDateTime(consent.createdAt.toISOString()),
                        ],
                      ]}
                    />
                    <ConfirmActionButton
                      label={messages.oauthConsents.revoke}
                      title={messages.oauthConsents.revokeTitle}
                      description={formatMessage(messages.oauthConsents.revokeDescription, {
                        clientId: consent.clientId,
                      })}
                      isPending={revoke.isPending && revoke.variables === consent.id}
                      isDisabled={revoke.isPending}
                      onConfirm={() => revoke.mutate(consent.id)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </LoadState>
        </>
      )}
    </SettingsLayout>
  );
}
