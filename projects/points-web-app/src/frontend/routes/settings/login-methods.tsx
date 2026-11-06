import { Button } from "@heroui/react";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { LOGIN_PROVIDERS, authClient } from "../../auth/auth-client";
import { authErrorKindOf } from "../../auth/auth-error";
import { authRequest } from "../../auth/auth-request";
import { useLinkSocial } from "../../auth/use-link-social";
import { AuthCallbackErrorAlert } from "../../components/auth-callback-error-alert";
import { CompletionNotice } from "../../components/confirmation-panel";
import { LoadState } from "../../components/load-state";
import { ProblemMessage } from "../../components/problem-message";
import { SettingsLayout } from "../../components/settings-layout";
import { ProfileSection } from "../../components/target-display";
import { formatDateTime } from "../../i18n/format";
import { formatMessage, useMessages } from "../../i18n/messages";
import { searchChoiceOf, searchTextOf } from "../../search-params";

export const Route = createFileRoute("/settings/login-methods")({
  // 認証元から戻った後は、成功を`linkResult=LINKED`、失敗をBetter Authの`error`で受け取る。
  validateSearch: (search): { linkResult?: "LINKED"; error?: string } => ({
    linkResult: searchChoiceOf(search.linkResult, ["LINKED"]),
    error: searchTextOf(search.error),
  }),
  component: LoginMethodsPage,
});

/**
 * この画面の経路。
 * ログイン手段の追加の戻り先に使う。
 */
const LOGIN_METHODS_PATH = "/settings/login-methods";

/**
 * 本人のログイン手段の取得。
 * Better Auth標準の`listAccounts`で、ログイン手段とAccounts連携の行を取得する。
 */
const loginAccountsQueryOptions = queryOptions({
  queryKey: ["auth", "accounts"] as const,
  queryFn: () => authRequest(authClient.listAccounts()),
});

// --------------------------------------------------

/**
 * ログイン手段の画面。
 * 追加済みのGoogle・GitHubのログイン手段の一覧と、今の本人へのログイン手段の追加を表示する。
 * ログイン手段の解除は提供しない。
 * 別のPointsアカウントへのログインは、アカウントのメニューの別の操作として案内する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#oauthログイン
 * @see ./login-methods.test.tsx
 */
function LoginMethodsPage() {
  const messages = useMessages();
  const { linkResult, error } = Route.useSearch();
  const loginAccounts = useQuery(loginAccountsQueryOptions);
  const link = useLinkSocial({
    callbackPath: `${LOGIN_METHODS_PATH}?linkResult=LINKED`,
    errorCallbackPath: LOGIN_METHODS_PATH,
  });
  return (
    <SettingsLayout title={messages.pageTitles.loginMethods}>
      {() => (
        <>
          {linkResult === "LINKED" && <CompletionNotice title={messages.loginMethods.added} />}
          {error !== undefined && (
            <AuthCallbackErrorAlert
              title={messages.loginMethods.addFailedTitle}
              message={messages.authError[authErrorKindOf(error)]}
              code={error}
            />
          )}
          <ProfileSection title={messages.loginMethods.listTitle}>
            <LoadState query={loginAccounts}>
              {(accounts) => (
                <ul aria-label={messages.loginMethods.listTitle} className="flex flex-col gap-2">
                  {LOGIN_PROVIDERS.flatMap((provider) =>
                    accounts
                      .filter((account) => account.providerId === provider.id)
                      .map((account) => (
                        <li key={account.id} className="flex flex-wrap gap-x-4 text-sm">
                          <span className="font-bold">{provider.label}</span>
                          <span>
                            {formatMessage(messages.common.labeledValue, {
                              label: messages.loginMethods.addedAt,
                              value: formatDateTime(account.createdAt.toISOString()),
                            })}
                          </span>
                        </li>
                      )),
                  )}
                </ul>
              )}
            </LoadState>
            <p className="text-sm text-muted">{messages.loginMethods.noRemoval}</p>
          </ProfileSection>
          <ProfileSection title={messages.loginMethods.addTitle}>
            <p className="text-sm">{messages.loginMethods.addDescription}</p>
            <div className="flex flex-wrap gap-2">
              {LOGIN_PROVIDERS.map((provider) => (
                <Button
                  key={provider.id}
                  variant="secondary"
                  isDisabled={link.isStarting}
                  onPress={() => link.start(provider.id)}
                >
                  {formatMessage(messages.loginMethods.add, { provider: provider.label })}
                </Button>
              ))}
            </div>
            {link.error !== null && <ProblemMessage error={link.error} />}
          </ProfileSection>
        </>
      )}
    </SettingsLayout>
  );
}
