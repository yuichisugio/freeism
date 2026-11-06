import { Button, buttonVariants, Chip, Spinner } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import type { PointBalance } from "../../shared/contracts/point-balances";
import type { SuccessBody } from "../../shared/contracts/success-body";
import { formatAmountForDisplay } from "../../shared/utils/amount-display";
import { useSessionUser } from "../auth/session-user";
import { LoadState } from "../components/load-state";
import { useOpenLogin } from "../components/login-dialog";
import { PageLayout } from "../components/page-layout";
import { formatMessage, useMessages } from "../i18n/messages";
import { apiQueryOptions } from "../query/api-query";
import { useUnreadNotificationCount } from "../query/notification-queries";

export const Route = createFileRoute("/")({
  component: HomePage,
});

/**
 * 本人の残高一覧の取得。
 */
const pointBalancesQueryOptions = apiQueryOptions<SuccessBody<PointBalance[]>>({
  path: "/me/point-balances",
  access: "session",
});

/**
 * ホーム。
 * 未ログインでは紹介と、検索・ログイン・ドキュメントへの導線を表示する。
 * ログイン中は、残高一覧・お知らせ・受領の案内・管理対象への導線を表示する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 * @see ./index.test.tsx
 */
function HomePage() {
  const messages = useMessages();
  const user = useSessionUser();
  if (user === undefined)
    return <Spinner className="m-4" aria-label={messages.loadState.loading} />;
  return user ? <SignedInHome /> : <IntroHome />;
}

/**
 * 未ログインのホーム。
 */
function IntroHome() {
  const messages = useMessages();
  const openLogin = useOpenLogin();
  return (
    <PageLayout title={messages.home.introTitle}>
      {messages.home.intro.map((paragraph) => (
        <p key={paragraph} className="mt-2">
          {paragraph}
        </p>
      ))}
      <div className="mt-4 flex flex-wrap gap-2">
        <Link to="/search" className={buttonVariants({ variant: "primary" })}>
          {messages.home.search}
        </Link>
        <Button variant="secondary" onPress={() => openLogin("signIn")}>
          {messages.header.login}
        </Button>
        <Link to="/docs" className={buttonVariants({ variant: "tertiary" })}>
          {messages.home.docs}
        </Link>
      </div>
    </PageLayout>
  );
}

/**
 * ログイン中のホーム。
 * 残高一覧と、通知（未読があれば未読の総数）・受領・管理対象への導線を表示する。
 */
function SignedInHome() {
  const messages = useMessages();
  const unreadCount = useUnreadNotificationCount();
  const balances = useQuery(pointBalancesQueryOptions);
  return (
    <PageLayout title={messages.home.title}>
      <HomeSection title={messages.home.balances}>
        <LoadState
          query={balances}
          isEmpty={({ data }) => data.length === 0}
          empty={<p>{messages.home.balancesEmpty}</p>}
        >
          {({ data }) => (
            <ul className="divide-y divide-separator">
              {data.map((balance) => (
                <li
                  key={balance.evaluationCriterionId}
                  className="flex flex-wrap items-center gap-2 py-2"
                >
                  <span className="mr-auto">{balance.name}</span>
                  {balance.status === "INACTIVE" && <Chip size="sm">{messages.home.inactive}</Chip>}
                  <span className="font-mono">{formatAmountForDisplay(balance.balance)}</span>
                </li>
              ))}
            </ul>
          )}
        </LoadState>
      </HomeSection>
      <HomeSection title={messages.home.notifications}>
        <p>{messages.home.notificationsDescription}</p>
        {unreadCount !== undefined && unreadCount > 0 && (
          <p className="font-bold">
            {formatMessage(messages.home.unreadNotifications, { count: unreadCount })}
          </p>
        )}
        <Link to="/notifications" className="underline">
          {messages.home.notificationsLink}
        </Link>
      </HomeSection>
      <HomeSection title={messages.home.receipt}>
        <p>{messages.home.receiptDescription}</p>
        <Link to="/settings/connections" className="underline">
          {messages.home.receiptLink}
        </Link>
      </HomeSection>
      <HomeSection title={messages.home.managed}>
        <p>{messages.home.managedDescription}</p>
        <Link to="/settings/managed" className="underline">
          {messages.home.managedLink}
        </Link>
      </HomeSection>
    </PageLayout>
  );
}

/**
 * ホームの区画。
 */
function HomeSection({ title, children }: Readonly<{ title: string; children: ReactNode }>) {
  return (
    <section className="mt-6 flex flex-col items-start gap-2">
      <h2 className="text-lg font-bold">{title}</h2>
      {children}
    </section>
  );
}
