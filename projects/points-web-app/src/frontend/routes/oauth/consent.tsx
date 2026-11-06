import { Alert, Button } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation } from "@tanstack/react-router";

import type { OAuthConsentPreview } from "../../../shared/contracts/oauth-consent";
import type { SuccessBody } from "../../../shared/contracts/success-body";
import { oauthAuthClient } from "../../auth/auth-client";
import type { SessionUser } from "../../auth/session-user";
import { LoadState } from "../../components/load-state";
import { PageLayout } from "../../components/page-layout";
import { SignInGate } from "../../components/sign-in-gate";
import { displayUserName } from "../../i18n/display-names";
import { formatMessage, useMessages } from "../../i18n/messages";
import { apiQueryOptions } from "../../query/api-query";

export const Route = createFileRoute("/oauth/consent")({
  component: OAuthConsentPage,
});

/**
 * 外部アプリの認可で、本人の同意が必要なときにOAuth Providerが移す同意画面。
 * 表示の前に、画面のURLの署名付きのクエリをPointsのサーバーで確かめ、アプリの公開情報と要求されたscopeを取得する。
 * 未ログインならログインを案内し、ログインの後はこの画面へ戻る。
 * 改変・期限切れのクエリは、取得の失敗として連携先のアプリからのやり直しを案内する。
 * 退会済みの本人は、取得の失敗から再開の画面へ移る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#同意と連携の開始
 * @see ./consent.test.tsx
 */
function OAuthConsentPage() {
  const messages = useMessages();
  return (
    <SignInGate title={messages.oauthConsent.title}>
      {(user) => <ConsentRequest user={user} />}
    </SignInGate>
  );
}

/**
 * 認可を求めるアプリと委任する内容の表示と、許可・拒否。
 * 許可・拒否は標準の`oauth2.consent`で確定し、標準のクライアントが返った移動先（外部アプリ）へ画面を移す。
 * `profile`のscopeは、表示名の提供として説明する。
 * 署名付きのクエリは、`oauthAuthClient`の標準の`oauthProviderClient`が確定の要求へ付ける。
 */
function ConsentRequest({ user }: Readonly<{ user: SessionUser }>) {
  const messages = useMessages();
  const oauthQuery = useLocation({ select: ({ searchStr }) => searchStr.replace(/^\?/, "") });
  const preview = useQuery(
    apiQueryOptions<SuccessBody<OAuthConsentPreview>>({
      path: "/me/oauth-consent/preview",
      body: { oauthQuery },
      access: "session",
    }),
  );
  const decide = useMutation({
    mutationFn: async (accept: boolean) => {
      const { error } = await oauthAuthClient.oauth2.consent({ accept });
      if (error) throw new Error(error.message ?? error.statusText);
    },
  });

  // 確定に成功した後は、外部アプリへ画面が移るまで操作させない。
  const isDeciding = decide.isPending || decide.isSuccess;

  return (
    <PageLayout title={messages.oauthConsent.title}>
      <div className="mt-4">
        <LoadState query={preview}>
          {({ data }) => (
            <>
              <h2 className="text-xl font-bold">
                {formatMessage(messages.oauthConsent.request, { name: data.client.name })}
              </h2>
              {data.client.description !== null && (
                <p className="mt-2 whitespace-pre-wrap">{data.client.description}</p>
              )}
              <ul className="mt-2 text-sm">
                {data.client.uri !== null && (
                  <li>
                    <a
                      href={data.client.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline"
                    >
                      {messages.oauthConsent.appUri}
                    </a>
                  </li>
                )}
                <li>
                  {formatMessage(messages.oauthConsent.clientId, {
                    clientId: data.client.clientId,
                  })}
                </li>
                <li>
                  {formatMessage(messages.oauthConsent.redirectOrigin, {
                    origin: data.redirectOrigin,
                  })}
                </li>
              </ul>
              <p className="mt-4 text-sm">
                {formatMessage(messages.oauthConsent.signedInAs, {
                  name: displayUserName(user.name, messages),
                  userId: user.id,
                })}
              </p>
              <h3 className="mt-4 font-bold">{messages.oauthConsent.scopesTitle}</h3>
              <ul className="mt-2 list-disc pl-5">
                {data.scopes
                  .filter((scope) => scope !== "profile")
                  .map((scope) => (
                    <li key={scope}>{messages.oauthConsent.scopes[scope]}</li>
                  ))}
                {data.providesDisplayName && <li>{messages.oauthConsent.displayName}</li>}
              </ul>
              <p className="mt-4 text-sm">{messages.oauthConsent.revocable}</p>
              {decide.isError && (
                <Alert status="danger" role="alert" className="mt-4">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Title>{messages.oauthConsent.decisionFailed}</Alert.Title>
                  </Alert.Content>
                </Alert>
              )}
              <div className="mt-4 flex flex-wrap gap-4">
                <Button isDisabled={isDeciding} onPress={() => decide.mutate(true)}>
                  {messages.oauthConsent.approve}
                </Button>
                <Button
                  variant="secondary"
                  isDisabled={isDeciding}
                  onPress={() => decide.mutate(false)}
                >
                  {messages.oauthConsent.deny}
                </Button>
              </div>
            </>
          )}
        </LoadState>
      </div>
    </PageLayout>
  );
}
