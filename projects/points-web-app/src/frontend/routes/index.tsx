import { Button, buttonVariants, Spinner } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";

import type { PointHistoryBody } from "../../shared/contracts/point-history";
import { formatAmountForDisplay } from "../../shared/utils/amount-display";
import { type SessionUser, useSessionUser } from "../auth/session-user";
import { Amount } from "../components/amount";
import { DataTable } from "../components/data-table";
import { LoadState } from "../components/load-state";
import { useOpenLogin } from "../components/login-dialog";
import { MainContent, PageLayout } from "../components/page-layout";
import { PointHistoryTable } from "../components/point-history";
import { EmptyNotice } from "../components/row-list";
import { CriterionLink, ProfileSection, TargetBadges } from "../components/target-display";
import { formatMessage, useMessages } from "../i18n/messages";
import { apiQueryOptions } from "../query/api-query";
import { type OwnPointItem, ownProfileQueryOptions } from "../query/viewer-queries";

/**
 * ホームに並べる、最近の増減の件数。
 */
const RECENT_HISTORY_COUNT = 5;

export const Route = createFileRoute("/")({
  component: HomePage,
});

/**
 * ホーム。
 * 未ログインでは紹介と、検索・ログイン・ドキュメントへの導線を表示する。
 * ログイン中は、評価軸ごとの金額と最近の増減を表示する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 * @see ./index.test.tsx
 */
function HomePage() {
  const messages = useMessages();
  const user = useSessionUser();
  if (user === undefined)
    return <Spinner className="m-4" aria-label={messages.loadState.loading} />;
  return user ? <SignedInHome user={user} /> : <IntroHome />;
}

/**
 * 未ログインのホーム。
 */
function IntroHome() {
  const messages = useMessages();
  const openLogin = useOpenLogin();
  return (
    <MainContent>
      <div className="flex flex-col items-start gap-6 pt-6 md:pt-14">
        <h1 className="max-w-160 text-3xl leading-snug font-bold text-balance [word-break:auto-phrase] md:text-4xl">
          {messages.home.introTitle}
        </h1>
        <div className="flex flex-wrap gap-2">
          <Button size="lg" onPress={() => openLogin("signIn")}>
            {messages.header.login}
          </Button>
          <Link to="/search" className={buttonVariants({ variant: "outline", size: "lg" })}>
            {messages.home.search}
          </Link>
          <Link to="/docs" className={buttonVariants({ variant: "outline", size: "lg" })}>
            {messages.home.docs}
          </Link>
        </div>
        <div className="mt-6 grid gap-x-8 gap-y-4 text-muted md:grid-cols-3">
          {messages.home.intro.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      </div>
    </MainContent>
  );
}

/**
 * ログイン中のホーム。
 * ポイントがまだなければ、Accounts連携での受領を案内する。
 */
function SignedInHome({ user }: Readonly<{ user: SessionUser }>) {
  const messages = useMessages();
  const profile = useQuery(ownProfileQueryOptions(user.id));
  return (
    <PageLayout
      title={messages.home.title}
      actions={
        <>
          <Link to="/settings/transfer" className={buttonVariants({ variant: "outline" })}>
            {messages.pageTitles.transfer}
          </Link>
          <Link to="/settings/exchange" className={buttonVariants()}>
            {messages.pageTitles.exchange}
          </Link>
        </>
      }
    >
      <LoadState query={profile}>
        {({ data: { points } }) =>
          "items" in points && points.items.length > 0 ? (
            <>
              <BalanceTable items={points.items} />
              <RecentHistory userId={user.id} />
            </>
          ) : (
            <EmptyNotice
              action={
                <Link to="/settings/connections" className={buttonVariants()}>
                  {messages.home.receiptLink}
                </Link>
              }
            >
              {messages.home.balancesEmpty}
              <br />
              {messages.home.receiptDescription}
            </EmptyNotice>
          )
        }
      </LoadState>
    </PageLayout>
  );
}

/**
 * 評価軸ごとの残高・使える額・累計評価額と、交換・譲渡への導線。
 * 停止中の評価軸は、交換と譲渡に使えないため導線を置かない。
 */
function BalanceTable({ items }: Readonly<{ items: readonly OwnPointItem[] }>) {
  const messages = useMessages();
  return (
    <DataTable
      label={messages.home.title}
      columns={[
        { label: messages.history.criterion },
        { label: messages.userProfile.balance, isNumber: true },
        { label: messages.settingsPoints.spendableBalance, isNumber: true, isWideOnly: true },
        { label: messages.userProfile.evaluationTotal, isNumber: true, isWideOnly: true },
        {
          label: <span className="sr-only">{messages.home.actions}</span>,
          isNumber: true,
          isWideOnly: true,
        },
      ]}
      rows={items.map((item) => ({
        key: item.evaluationCriterionId,
        cells: [
          <div key="criterion" className="flex flex-wrap items-center gap-2">
            <CriterionLink id={item.evaluationCriterionId} name={item.name} />
            <TargetBadges status={item.status} />
          </div>,
          <strong key="balance">
            <OwnAmount value={item.balance} />
          </strong>,
          <OwnAmount key="spendable" value={item.spendableBalance} />,
          <OwnAmount key="evaluationTotal" value={item.evaluationTotal} />,
          item.status === "ACTIVE" && <PointActions key="actions" item={item} />,
        ],
        narrowDetail: (
          <p className="mt-0.5 text-[13px] text-muted tabular-nums">
            {formatMessage(messages.home.balanceDetail, {
              spendable: formatAmountForDisplay(item.spendableBalance ?? "0"),
              evaluationTotal: formatAmountForDisplay(item.evaluationTotal ?? "0"),
            })}
          </p>
        ),
      }))}
    />
  );
}

/**
 * 本人の取得では必ず返る、本人の金額。
 */
function OwnAmount({ value }: Readonly<{ value: string | undefined }>) {
  return value === undefined ? null : <Amount value={value} />;
}

/**
 * 評価軸を指定した、交換と譲渡への導線。
 */
function PointActions({ item }: Readonly<{ item: OwnPointItem }>) {
  const messages = useMessages();
  const className = buttonVariants({ variant: "ghost", size: "sm" });
  return (
    <div className="flex justify-end">
      <Link
        to="/settings/exchange"
        search={{ source: item.evaluationCriterionId }}
        aria-label={formatMessage(messages.home.exchangeOf, { name: item.name })}
        className={className}
      >
        {messages.pageTitles.exchange}
      </Link>
      <Link
        to="/settings/transfer"
        search={{ criterion: item.evaluationCriterionId }}
        aria-label={formatMessage(messages.home.transferOf, { name: item.name })}
        className={className}
      >
        {messages.pageTitles.transfer}
      </Link>
    </div>
  );
}

/**
 * 最近の増減と、履歴の画面への導線。
 */
function RecentHistory({ userId }: Readonly<{ userId: string }>) {
  const messages = useMessages();
  const history = useQuery(
    apiQueryOptions<PointHistoryBody>({
      path: `/users/${encodeURIComponent(userId)}/history`,
      body: { page: 1 },
      access: "session",
    }),
  );
  return (
    <ProfileSection
      title={messages.home.recentHistory}
      action={
        <Link
          to="/settings/points"
          search={{ tab: "history" }}
          className={buttonVariants({ variant: "ghost", size: "sm" })}
        >
          {messages.home.allHistory}
        </Link>
      }
    >
      <LoadState
        query={history}
        isEmpty={({ data }) => data.length === 0}
        empty={<EmptyNotice>{messages.history.emptyOwn}</EmptyNotice>}
      >
        {({ data }) => (
          <PointHistoryTable
            items={data.slice(0, RECENT_HISTORY_COUNT)}
            historyPage="/settings/points"
          />
        )}
      </LoadState>
    </ProfileSection>
  );
}
