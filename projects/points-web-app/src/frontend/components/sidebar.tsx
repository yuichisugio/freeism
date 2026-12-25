import { Button, Kbd, Modal } from "@heroui/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, type LinkProps, useLocation } from "@tanstack/react-router";
import {
  ArrowLeftRight,
  Bell,
  BookOpen,
  History,
  House,
  Languages,
  LayoutGrid,
  Menu,
  Search,
  Send,
  Settings,
} from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";

import type { SessionUser } from "../auth/session-user";
import { changeLanguage, useOtherLanguage } from "../i18n/language";
import { formatMessage, useMessages } from "../i18n/messages";
import {
  notificationsQueryOptions,
  useUnreadNotificationCount,
} from "../query/notification-queries";
import { pointBalancesQueryOptions } from "../query/point-balance-queries";
import { AccountMenu } from "./account-menu";
import { useCommandShortcut } from "./command-dialog";
import { TargetDot } from "./target-mark";
import { useWideScreen } from "./wide-screen";

/**
 * 未読の総数の表示の上限。
 * 上限を超える数は、上限に`+`を付けて示す。
 */
const UNREAD_DISPLAY_LIMIT = 99;

/**
 * サイドバーの項目の見た目。
 * スマートフォンの幅では、指で押しやすい高さと文字の大きさにする。
 */
const ITEM_CLASS =
  "flex min-h-11 w-full shrink-0 items-center gap-2.5 rounded-3xl px-2.5 py-1 text-left text-base hover:bg-default aria-[current=page]:bg-default-hover aria-[current=page]:font-semibold md:min-h-8.5 md:text-sm md:text-muted md:aria-[current=page]:text-foreground [&>svg]:size-5 [&>svg]:shrink-0 [&>svg]:text-muted md:[&>svg]:size-4.25 md:[&>svg]:text-current";

/**
 * サイドバーの項目のうち、評価軸のほかのもの。
 */
type NavigationItem =
  | "home"
  | "history"
  | "exchange"
  | "transfer"
  | "managed"
  | "settings"
  | "notifications"
  | "search"
  | "docs";

/**
 * 表示中の画面の経路と、サイドバーの項目の対応。
 * 上から順に比べ、最初に合ったものを表示中の項目とする。
 */
const ITEM_OF_PATH: readonly [path: RegExp, item: NavigationItem][] = [
  [/^\/$/, "home"],
  [/^\/settings\/exchange/, "exchange"],
  [/^\/settings\/transfer/, "transfer"],
  [/^\/settings\/managed|^\/(criteria|package)\/(new|[^/]+\/manage)|^\/admin\//, "managed"],
  [/^\/settings/, "settings"],
  [/^\/notifications/, "notifications"],
  [/^\/search/, "search"],
  [/^\/docs/, "docs"],
];

// --------------------------------------------------

/**
 * ログイン中の、画面を移る枠。
 * PCの幅では画面の左にサイドバーを置き、スマートフォンの幅ではヘッダーのボタンから同じ内容を画面いっぱいに開く。
 * 同じ項目を2つ描かないよう、画面の幅で片方だけを描く。
 * ログイン中と分かるのはhydrationの後のため、最初から実際の幅で描いてよい。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 * @see ./app-shell.test.tsx
 */
export function Sidebar({ user, onSearch }: Readonly<{ user: SessionUser; onSearch: () => void }>) {
  const messages = useMessages();
  const isWide = useWideScreen();
  if (!isWide) return <PhoneHeader user={user} onSearch={onSearch} />;
  return (
    <nav
      aria-label={messages.header.navigation}
      className="sticky top-0 flex h-dvh flex-col gap-px overflow-y-auto border-r border-separator bg-surface-secondary px-2.5 pt-3"
    >
      <HomeLogo className="mb-2 px-2.5 py-1.5" />
      <SidebarItems user={user} onSearch={onSearch} />
    </nav>
  );
}

/**
 * スマートフォンの幅のヘッダーと、画面いっぱいに開くメニュー。
 * 開いたときの画面のURLを持ち、別の画面へ移ると閉じる。
 */
function PhoneHeader({ user, onSearch }: Readonly<{ user: SessionUser; onSearch: () => void }>) {
  const messages = useMessages();
  const unreadCount = useUnreadCountOnNavigation();
  const href = useLocation({ select: (location) => location.href });
  const [openedHref, setOpenedHref] = useState<string | null>(null);
  const close = () => setOpenedHref(null);
  return (
    <header className="sticky top-0 z-10 flex h-13 items-center border-b border-separator bg-background px-2">
      <Button
        isIconOnly
        size="lg"
        variant="ghost"
        aria-label={messages.header.openMenu}
        onPress={() => setOpenedHref(href)}
      >
        <Menu aria-hidden="true" />
      </Button>
      <HomeLogo className="mr-auto" />
      <Button
        isIconOnly
        size="lg"
        variant="ghost"
        aria-label={messages.header.search}
        onPress={onSearch}
      >
        <Search aria-hidden="true" />
      </Button>
      <Link
        to="/notifications"
        aria-label={notificationsLabelOf(unreadCount, messages)}
        className="relative grid size-11 place-items-center rounded-3xl"
      >
        <Bell aria-hidden="true" size={16} />
        {unreadCount > 0 && (
          <span className="absolute top-2.5 right-2.5 size-2 rounded-full bg-danger" />
        )}
      </Link>
      <Modal>
        <Modal.Backdrop
          isOpen={openedHref === href}
          onOpenChange={(isOpen) => setOpenedHref(isOpen ? href : null)}
        >
          <Modal.Container size="full">
            <Modal.Dialog
              aria-label={messages.header.menu}
              className="overflow-y-auto bg-background px-3 pt-0 pb-2"
            >
              <Modal.CloseTrigger
                aria-label={messages.common.close}
                className="top-1 right-2 size-11"
              />
              <HomeLogo
                className="flex h-13 shrink-0 items-center self-start px-1"
                onSelect={close}
              />
              <SidebarItems
                user={user}
                onSelect={close}
                onSearch={() => {
                  close();
                  onSearch();
                }}
              />
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>
    </header>
  );
}

/**
 * ホームへのロゴ。
 */
function HomeLogo({ className, onSelect }: Readonly<{ className: string; onSelect?: () => void }>) {
  return (
    <Link
      to="/"
      aria-label={useMessages().header.home}
      onClick={onSelect}
      className={`text-[15px] font-bold whitespace-nowrap ${className}`}
    >
      Freeism Points
    </Link>
  );
}

// --------------------------------------------------

/**
 * サイドバーの項目の一覧。
 * `onSelect`は、画面を移る項目を選んだときに呼ぶ。
 */
function SidebarItems({
  user,
  onSearch,
  onSelect,
}: Readonly<{ user: SessionUser; onSearch: () => void; onSelect?: () => void }>) {
  const messages = useMessages();
  const shortcut = useCommandShortcut();
  const otherLanguage = useOtherLanguage();
  const unreadCount = useUnreadCountOnNavigation();
  const current = useCurrentItem();
  return (
    <>
      <button
        type="button"
        aria-label={messages.header.search}
        aria-keyshortcuts={shortcut.ariaKeyShortcuts}
        aria-current={current === "search" ? "page" : undefined}
        className={ITEM_CLASS}
        onClick={onSearch}
      >
        <Search aria-hidden="true" />
        {messages.header.search}
        <Kbd
          aria-hidden="true"
          className="ml-auto hidden bg-transparent px-0 font-normal md:inline-flex"
        >
          {shortcut.label}
        </Kbd>
      </button>
      <SidebarLink
        to="/notifications"
        label={notificationsLabelOf(unreadCount, messages)}
        icon={<Bell aria-hidden="true" />}
        isCurrent={current === "notifications"}
        onSelect={onSelect}
      >
        {messages.header.notifications}
        {unreadCount > 0 && (
          <span className="ml-auto min-w-4.5 rounded-full bg-danger px-1.5 text-center text-xs leading-4.5 font-normal text-danger-foreground tabular-nums">
            {unreadCount > UNREAD_DISPLAY_LIMIT ? `${UNREAD_DISPLAY_LIMIT}+` : unreadCount}
          </span>
        )}
      </SidebarLink>
      <div className="h-2.5 shrink-0" />
      <SidebarLink
        to="/"
        icon={<House aria-hidden="true" />}
        isCurrent={current === "home"}
        onSelect={onSelect}
      >
        {messages.pageTitles.home}
      </SidebarLink>
      <SidebarLink
        to="/settings/points"
        search={{ tab: "history" }}
        icon={<History aria-hidden="true" />}
        isCurrent={current === "history"}
        onSelect={onSelect}
      >
        {messages.pageTitles.history}
      </SidebarLink>
      <SidebarLink
        to="/settings/exchange"
        icon={<ArrowLeftRight aria-hidden="true" />}
        isCurrent={current === "exchange"}
        onSelect={onSelect}
      >
        {messages.pageTitles.exchange}
      </SidebarLink>
      <SidebarLink
        to="/settings/transfer"
        icon={<Send aria-hidden="true" />}
        isCurrent={current === "transfer"}
        onSelect={onSelect}
      >
        {messages.pageTitles.transfer}
      </SidebarLink>
      <SidebarLink
        to="/settings/managed"
        icon={<LayoutGrid aria-hidden="true" />}
        isCurrent={current === "managed"}
        onSelect={onSelect}
      >
        {messages.pageTitles.managed}
      </SidebarLink>
      <CriterionLinks isManaging={current === "managed"} onSelect={onSelect} />
      <div className="min-h-3 flex-1" />
      <SidebarLink
        to="/settings"
        icon={<Settings aria-hidden="true" />}
        isCurrent={current === "settings"}
        onSelect={onSelect}
      >
        {messages.pageTitles.settings}
      </SidebarLink>
      <SidebarLink
        to="/docs"
        icon={<BookOpen aria-hidden="true" />}
        isCurrent={current === "docs"}
        onSelect={onSelect}
      >
        {messages.staticPages.docs}
      </SidebarLink>
      <button type="button" className={ITEM_CLASS} onClick={() => changeLanguage(otherLanguage)}>
        <Languages aria-hidden="true" />
        <span lang={otherLanguage}>{messages.header.otherLanguage}</span>
      </button>
      <div className="sticky bottom-0 mt-1.5 shrink-0 border-t border-separator bg-inherit py-1.5">
        <AccountMenu user={user} />
      </div>
    </>
  );
}

/**
 * 本人が残高を持つ評価軸のプロフィールへのリンク。
 * 評価軸の管理の画面では、管理の項目を表示中とするため、評価軸を表示中としない。
 */
function CriterionLinks({
  isManaging,
  onSelect,
}: Readonly<{ isManaging: boolean; onSelect?: () => void }>) {
  const messages = useMessages();
  const headingId = useId();
  const pathname = useLocation({ select: (location) => location.pathname });
  const criteria = useQuery(pointBalancesQueryOptions).data?.data ?? [];
  if (criteria.length === 0) return null;
  return (
    <>
      <h2 id={headingId} className="px-2.5 pt-4 pb-1 text-xs font-medium text-muted">
        {messages.header.criteria}
      </h2>
      <ul aria-labelledby={headingId} className="flex shrink-0 flex-col gap-px">
        {criteria.map(({ evaluationCriterionId, name }) => (
          <li key={evaluationCriterionId}>
            <SidebarLink
              to="/criteria/$evaluationCriterionId"
              params={{ evaluationCriterionId }}
              icon={<TargetDot id={evaluationCriterionId} />}
              isCurrent={
                !isManaging && `${pathname}/`.startsWith(`/criteria/${evaluationCriterionId}/`)
              }
              onSelect={onSelect}
            >
              <span className="truncate">{name}</span>
            </SidebarLink>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * サイドバーの、画面を移る項目。
 * 表示中の項目は、子の画面でも示せるよう`isCurrent`で決める。
 * TanStack Routerの標準の判定は、経路とクエリが完全に一致するときだけに絞る。
 */
function SidebarLink({
  label,
  icon,
  isCurrent,
  onSelect,
  children,
  ...link
}: Readonly<
  Pick<LinkProps, "to" | "params" | "search"> & {
    label?: string;
    icon: ReactNode;
    isCurrent: boolean;
    onSelect?: () => void;
    children: ReactNode;
  }
>) {
  return (
    <Link
      {...link}
      activeOptions={{ exact: true }}
      aria-label={label}
      aria-current={isCurrent ? "page" : undefined}
      className={ITEM_CLASS}
      onClick={onSelect}
    >
      {icon}
      {children}
    </Link>
  );
}

// --------------------------------------------------

/**
 * 表示中の画面に対応する、サイドバーの項目。
 */
function useCurrentItem(): NavigationItem | undefined {
  return useLocation({
    select: ({ pathname, search }) =>
      pathname === "/settings/points" && "tab" in search
        ? "history"
        : ITEM_OF_PATH.find(([path]) => path.test(pathname))?.[1],
  });
}

/**
 * 本人の未読の総数を返す。
 * 画面を移るたびに、30秒の`staleTime`を過ぎていれば取得し直す。
 * タブへ戻ったときと確定の後は、TanStack Queryの標準の再取得に任せる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通知の閲覧と保存
 */
function useUnreadCountOnNavigation(): number {
  const queryClient = useQueryClient();
  const pathname = useLocation({ select: (location) => location.pathname });
  useEffect(() => {
    void queryClient.prefetchQuery(notificationsQueryOptions({}));
  }, [pathname, queryClient]);
  return useUnreadNotificationCount() ?? 0;
}

/**
 * 通知の入口の名前。
 * 未読があれば、件数を含めて読み上げさせる。
 */
function notificationsLabelOf(
  unreadCount: number,
  messages: ReturnType<typeof useMessages>,
): string {
  return unreadCount === 0
    ? messages.header.notifications
    : formatMessage(messages.header.notificationsWithUnread, { count: unreadCount });
}
