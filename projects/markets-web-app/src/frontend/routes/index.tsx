import { Button } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import type { PointBalance, PointsConnection } from "../../shared/contracts/points-connections.ts";
import { apiPath } from "../api/api-client.ts";
import { useLogin } from "../auth/login-modal.tsx";
import { useViewer } from "../auth/viewer.tsx";
import { ButtonLink } from "../components/app-link.tsx";
import { Amount } from "../components/amount.tsx";
import { LoadFailure } from "../components/failure-notice.tsx";
import { IdentityMark } from "../components/identity-mark.tsx";
import { UnreadBadge } from "../components/layout/notification-link.tsx";
import { Notice } from "../components/notice.tsx";
import { PageHeading, Section } from "../components/panel.tsx";
import { EmptyMessage, Loading, QueryResult } from "../components/query-result.tsx";
import { formatNumber } from "../i18n/format.ts";
import { useMessages } from "../i18n/language.ts";
import { authMessages } from "../i18n/messages/auth-messages.ts";
import { homeMessages } from "../i18n/messages/home-messages.ts";
import { layoutMessages } from "../i18n/messages/layout-messages.ts";
import { dataQuery } from "../query/api-query.ts";
import { useUnreadCount } from "../query/notifications.ts";

export const Route = createFileRoute("/")({ component: HomeScreen });

/** ホーム。未ログインではサービスの紹介、ログイン中は連携ごとの残高を表示する。 */
function HomeScreen() {
  const viewer = useViewer();
  switch (viewer.status) {
    case "loading":
      return <Loading />;
    case "failed":
      return (
        <LoadFailure
          error={viewer.error}
          isReloading={viewer.isReloading}
          onReload={viewer.reload}
        />
      );
    case "guest":
      return <Introduction />;
    case "user":
      return <Balances />;
  }
}

// --------------------------------------------------

function Introduction() {
  const { introduction } = useMessages(homeMessages);
  const { searchAuctions, docs } = useMessages(layoutMessages);
  const { login } = useMessages(authMessages);
  const openLogin = useLogin();
  return (
    <div className="grid max-w-160 gap-4 pt-6 wide:pt-14">
      <h1 className="text-[28px] leading-snug wide:text-[34px]">{introduction.title}</h1>
      <p className="text-muted text-base">{introduction.description}</p>
      <div className="flex flex-wrap gap-2 pt-2">
        <ButtonLink href="/auctions">{searchAuctions}</ButtonLink>
        <Button onPress={() => openLogin()} variant="outline">
          {login}
        </Button>
        <ButtonLink href="/docs" variant="ghost">
          {docs}
        </ButtonLink>
      </div>
    </div>
  );
}

function Balances() {
  const messages = useMessages(homeMessages);
  const { notifications } = useMessages(layoutMessages);
  const unreadCount = useUnreadCount();
  const connections = useQuery(dataQuery<PointsConnection[]>("session", "/me/points-connections"));
  return (
    <>
      <PageHeading
        action={
          <ButtonLink
            aria-label={notifications(unreadCount)}
            href="/notifications"
            variant="outline"
          >
            {notifications(0)}
            <UnreadBadge count={unreadCount} />
          </ButtonLink>
        }
      >
        {messages.balances}
      </PageHeading>
      <QueryResult query={connections}>
        {(items) =>
          items.length === 0 ? (
            <EmptyMessage>
              <p>{messages.noConnections}</p>
              <ButtonLink href="/settings/points-connection">{messages.connect}</ButtonLink>
            </EmptyMessage>
          ) : (
            <div className="grid gap-7">
              {items.map((connection) => (
                <Section
                  key={connection.pointsConnectionId}
                  title={
                    <>
                      {connection.providerDisplayName}{" "}
                      <code className="text-muted text-[13px] font-normal wrap-anywhere">
                        {connection.pointsUserId}
                      </code>
                    </>
                  }
                >
                  {connection.isActive ? (
                    <ConnectionBalances connection={connection} />
                  ) : (
                    <Notice status="warning">
                      <p>{messages.reauthorizationRequired}</p>
                      <ButtonLink
                        className="mt-1"
                        href="/settings/points-connection"
                        size="sm"
                        variant="outline"
                      >
                        {messages.reauthorize}
                      </ButtonLink>
                    </Notice>
                  )}
                </Section>
              ))}
            </div>
          )
        }
      </QueryResult>
    </>
  );
}

function ConnectionBalances({ connection }: { connection: PointsConnection }) {
  const messages = useMessages(homeMessages);
  const balances = useQuery(
    dataQuery<PointBalance[]>(
      "session",
      apiPath`/me/points-connections/${connection.pointsConnectionId}/balances`,
    ),
  );
  return (
    <QueryResult query={balances}>
      {(items) =>
        items.length === 0 ? (
          <EmptyMessage>{messages.noBalances}</EmptyMessage>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(280px,100%),1fr))] gap-4">
            {items.map(({ evaluationCriterionId, name, status, minimumUnit, balance }) => (
              <li
                className="bg-surface-secondary grid content-start gap-2 rounded-[20px] p-4.5"
                key={evaluationCriterionId}
              >
                <div className="flex items-center gap-2.5">
                  <IdentityMark id={evaluationCriterionId} name={name} />
                  <div className="min-w-0">
                    <h3 className="font-semibold wrap-anywhere">{name}</h3>
                    <code className="text-muted block text-xs wrap-anywhere">
                      {evaluationCriterionId}
                    </code>
                  </div>
                </div>
                <Amount size="md" value={balance} />
                <p className="text-muted text-[13px]">
                  {messages.minimumUnit(formatNumber(minimumUnit))}
                  {status === "INACTIVE" && ` / ${messages.suspended}`}
                </p>
              </li>
            ))}
          </ul>
        )
      }
    </QueryResult>
  );
}
