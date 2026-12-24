import { Alert, Button } from "@heroui/react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, useLocation } from "@tanstack/react-router";

import type { OAuthConsentPreview } from "../../../shared/contracts/oauth-consent";
import type { SuccessBody } from "../../../shared/contracts/success-body";
import { oauthAuthClient } from "../../auth/auth-client";
import type { SessionUser } from "../../auth/session-user";
import { LoadState } from "../../components/load-state";
import { PageLayout } from "../../components/page-layout";
import { Row, RowList } from "../../components/row-list";
import { SignInGate } from "../../components/sign-in-gate";
import { ExternalLink, FieldList, ProfileSection } from "../../components/target-display";
import { TargetMark } from "../../components/target-mark";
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
  const client = preview.data?.data.client;
  const userName = displayUserName(user.name, messages);

  return (
    <PageLayout
      title={
        client === undefined
          ? messages.oauthConsent.title
          : formatMessage(messages.oauthConsent.request, { name: client.name })
      }
      width="centered"
      mark={
        client !== undefined && (
          <TargetMark type="criterion" id={client.clientId} name={client.name} size="lg" />
        )
      }
      subtitle={
        client?.description != null && (
          <p className="mt-1 whitespace-pre-wrap text-muted">{client.description}</p>
        )
      }
    >
      <LoadState query={preview}>
        {({ data }) => (
          <>
            <RowList label={messages.accounts.signedIn}>
              <Row
                mark={<TargetMark type="user" id={user.id} name={userName} />}
                detail={formatMessage(messages.accounts.userId, { userId: user.id })}
              >
                <span className="font-semibold">{userName}</span>
              </Row>
            </RowList>
            <ProfileSection title={messages.oauthConsent.scopesTitle}>
              <RowList label={messages.oauthConsent.scopesTitle}>
                {data.scopes
                  .filter((scope) => scope !== "profile")
                  .map((scope) => (
                    <Row key={scope} detail={messages.oauthConsent.scopes[scope].description}>
                      <span className="font-semibold">
                        {messages.oauthConsent.scopes[scope].title}
                      </span>
                      <code className="font-mono text-xs text-muted">{scope}</code>
                    </Row>
                  ))}
              </RowList>
              {data.providesDisplayName && <p>{messages.oauthConsent.displayName}</p>}
            </ProfileSection>
            {decide.isError && (
              <Alert status="danger" role="alert">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Title>{messages.oauthConsent.decisionFailed}</Alert.Title>
                </Alert.Content>
              </Alert>
            )}
            <div className="grid grid-cols-[1fr_2fr] gap-2">
              <Button
                fullWidth
                size="lg"
                variant="outline"
                isDisabled={isDeciding}
                onPress={() => decide.mutate(false)}
              >
                {messages.oauthConsent.deny}
              </Button>
              <Button
                fullWidth
                size="lg"
                isDisabled={isDeciding}
                onPress={() => decide.mutate(true)}
              >
                {messages.oauthConsent.approve}
              </Button>
            </div>
            <div className="text-[13px] text-muted">
              <FieldList
                fields={[
                  [messages.oauthConsent.clientId, data.client.clientId],
                  [
                    messages.oauthConsent.appUri,
                    data.client.uri === null ? null : (
                      <ExternalLink key="uri" href={data.client.uri} />
                    ),
                  ],
                  [messages.oauthConsent.redirectOrigin, data.redirectOrigin],
                  [messages.oauthConsent.revocation, messages.oauthConsent.revocable],
                ]}
              />
            </div>
          </>
        )}
      </LoadState>
    </PageLayout>
  );
}
