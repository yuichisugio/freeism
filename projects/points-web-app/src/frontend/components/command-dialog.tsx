import { Header, ListBox, Modal, SearchField, Spinner } from "@heroui/react";
import { isMac } from "@react-aria/utils";
import { useQuery } from "@tanstack/react-query";
import { type LinkOptions, type LinkProps, linkOptions, useNavigate } from "@tanstack/react-router";
import { ArrowLeftRight, ChevronRight, type LucideIcon, Search } from "lucide-react";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { Autocomplete } from "react-aria-components/Autocomplete";

import type { SearchBody, SearchResultItem } from "../../shared/contracts/search";
import { useSessionUser } from "../auth/session-user";
import { formatMessage, type Messages, useMessages } from "../i18n/messages";
import { apiQueryOptions } from "../query/api-query";
import { ProblemMessage } from "./problem-message";
import {
  exchangeRatesLinkOptions,
  SearchResultDetails,
  searchResultLinkOptions,
  SearchResultMark,
  useSearchResultName,
} from "./search-result";

/**
 * 入力が止まってから検索を送るまでの待ち時間（ミリ秒）。
 * 1文字ごとに検索を送らず、無料枠のWorkersの回数とD1の読み出しを抑える。
 */
const SEARCH_DEBOUNCE_MS = 300;

/**
 * ダイアログに表示する検索結果の件数。
 */
const DIALOG_RESULT_LIMIT = 5;

/**
 * 移動の候補の1つ。
 * `signedInOnly`の候補は、ログイン中だけ表示する。
 */
interface Destination {
  to: NonNullable<LinkProps["to"]>;
  label: (messages: Messages) => string;
  signedInOnly?: boolean;
}

/**
 * 検索のダイアログから移れる画面。
 */
const DESTINATIONS: readonly Destination[] = [
  { to: "/", label: (messages) => messages.commandDialog.home },
  { to: "/search", label: (messages) => messages.pageTitles.search },
  {
    to: "/notifications",
    label: (messages) => messages.pageTitles.notifications,
    signedInOnly: true,
  },
  { to: "/settings", label: (messages) => messages.pageTitles.settings, signedInOnly: true },
  {
    to: "/settings/connections",
    label: (messages) => messages.pageTitles.connections,
    signedInOnly: true,
  },
  { to: "/settings/managed", label: (messages) => messages.pageTitles.managed, signedInOnly: true },
  { to: "/docs", label: (messages) => messages.staticPages.docs },
  { to: "/terms", label: (messages) => messages.staticPages.terms },
  { to: "/privacy", label: (messages) => messages.staticPages.privacy },
  { to: "/licenses", label: (messages) => messages.staticPages.licenses },
];

/**
 * 「検索結果をすべて見る」の項目のキー。
 */
const ALL_RESULTS_KEY = "all-results";

// --------------------------------------------------

/**
 * 検索のダイアログを開くキーボードの操作（MacはCommand+K、それ以外はCtrl+K）を返す。
 * `label`は画面の表示、`ariaKeyShortcuts`は`aria-keyshortcuts`の値とする。
 * 静的生成するページの描画とhydrationではCtrl+Kとし、描画の後に利用環境に合わせる。
 */
export function useCommandShortcut(): { label: string; ariaKeyShortcuts: string } {
  const mac = useSyncExternalStore(
    () => () => {},
    isMac,
    () => false,
  );
  return mac
    ? { label: "⌘K", ariaKeyShortcuts: "Meta+K" }
    : { label: "Ctrl+K", ariaKeyShortcuts: "Control+K" };
}

/**
 * MacのCommand+K、それ以外のCtrl+Kで、`onOpenChange(true)`を呼んでダイアログを開く。
 * 入力欄で入力中でも開けるよう、文書全体のキー操作を受ける。
 * `onOpenChange`には、描画のたびに変わらない`useState`の更新関数を渡す。
 */
export function useOpenOnCommandShortcut(onOpenChange: (isOpen: boolean) => void): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (isMac() ? event.metaKey : event.ctrlKey)) {
        event.preventDefault();
        onOpenChange(true);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onOpenChange]);
}

/**
 * 値の変化から`delayMs`の間変わらなかった値を返す。
 */
function useDebouncedValue<TValue>(value: TValue, delayMs: number): TValue {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

// --------------------------------------------------

/**
 * 検索と移動のダイアログ。
 * 入力前は検索の案内と移動の候補を、入力後は利用者・評価軸・パッケージを混ぜた検索結果5件と、語に合う移動の候補を表示する。
 * 入力欄にフォーカスを置いたまま、上下のキーで項目を選び、Enterで移動する。
 * 閉じると入力と結果を消す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#検索のダイアログ
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#入力フォーム表示補助
 * @see ./command-dialog.test.tsx
 */
export function CommandDialog({
  isOpen,
  onOpenChange,
}: Readonly<{ isOpen: boolean; onOpenChange: (isOpen: boolean) => void }>) {
  const messages = useMessages();
  return (
    <Modal>
      <Modal.Backdrop isOpen={isOpen} onOpenChange={onOpenChange}>
        <Modal.Container size="lg" placement="top">
          <Modal.Dialog aria-label={messages.commandDialog.title} className="p-0">
            <Modal.Body className="m-0 flex flex-col gap-1.5 p-2.5">
              {isOpen && <CommandSearch onClose={() => onOpenChange(false)} />}
            </Modal.Body>
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}

/**
 * ダイアログの入力欄と一覧。
 * 検索は入力が止まってから送り、語が変わったら前の取得を中止して最新の語の結果を表示する。
 * ログイン中は本人のセッションを送り、本人の「管理者・編集可能」のバッジを表示する。
 */
function CommandSearch({ onClose }: Readonly<{ onClose: () => void }>) {
  const messages = useMessages();
  const user = useSessionUser();
  const navigate = useNavigate();
  const nameOf = useSearchResultName();
  const [input, setInput] = useState("");
  const keyword = useDebouncedValue(input.trim(), SEARCH_DEBOUNCE_MS);
  const hasKeyword = input.trim() !== "";
  const results = useQuery({
    ...apiQueryOptions<SearchBody>({
      path: "/search",
      body: { q: keyword, pageSize: DIALOG_RESULT_LIMIT },
      access: "session",
    }),
    enabled: keyword !== "",
  });
  // 入力の途中の語や前の語の結果は一覧に入れず、Enterで前の語の結果へ移らないようにする。
  const isCurrentResult = keyword === input.trim();
  const items = hasKeyword && isCurrentResult ? (results.data?.data ?? []) : [];
  const lowerKeyword = input.trim().toLowerCase();
  const destinations = DESTINATIONS.filter(
    (destination) =>
      (user || !destination.signedInOnly) &&
      destination.label(messages).toLowerCase().includes(lowerKeyword),
  );

  // 一覧の項目のキーごとの移動先。
  // 一覧に描く項目は、すべてこの対応を持つ。
  const linkOf = new Map<string, LinkOptions>([
    ...items.flatMap((item) => [
      [resultKeyOf(item), searchResultLinkOptions(item)] as const,
      ...(item.type === "EVALUATION_CRITERION"
        ? [[ratesKeyOf(item), exchangeRatesLinkOptions(item.id)] as const]
        : []),
    ]),
    [ALL_RESULTS_KEY, linkOptions({ to: "/search", search: { q: input.trim() } })],
    ...destinations.map((destination) => [destination.to, { to: destination.to }] as const),
  ]);

  /**
   * 選んだ項目の画面へ移り、ダイアログを閉じる。
   */
  const select = (key: string) => {
    void navigate(linkOf.get(key)!);
    onClose();
  };

  return (
    <Autocomplete inputValue={input} onInputChange={setInput}>
      <div className="flex items-center gap-2">
        {/* 検索のためにだけ開くダイアログのため、開いたらすぐ入力できるよう入力欄へフォーカスを移す。 */}
        <SearchField
          // oxlint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          aria-label={messages.commandDialog.input}
          className="flex-1"
        >
          <SearchField.Group>
            <SearchField.SearchIcon />
            <SearchField.Input placeholder={messages.commandDialog.placeholder} />
            <SearchField.ClearButton />
          </SearchField.Group>
        </SearchField>
        <Modal.CloseTrigger aria-label={messages.common.close} className="static size-9" />
      </div>
      <output className="block px-2.5 text-[13px] text-muted empty:hidden">
        {!hasKeyword ? (
          messages.commandDialog.guide
        ) : results.isError ? null : !isCurrentResult || results.isFetching ? (
          <Spinner size="sm" aria-label={messages.commandDialog.searching} />
        ) : items.length === 0 ? (
          messages.commandDialog.empty
        ) : null}
      </output>
      {hasKeyword && results.isError && <ProblemMessage error={results.error} />}
      <ListBox
        aria-label={messages.commandDialog.list}
        className="max-h-[60dvh] overflow-y-auto"
        onAction={(key) => select(String(key))}
      >
        {hasKeyword && (
          <ListBox.Section>
            <Header>{messages.commandDialog.results}</Header>
            {items.flatMap((item) => [
              <CommandItem
                key={resultKeyOf(item)}
                id={resultKeyOf(item)}
                label={nameOf(item)}
                mark={<SearchResultMark item={item} size="sm" />}
                detail={<SearchResultDetails item={item} />}
                end={messages.targets.types[item.type]}
              />,
              ...(item.type === "EVALUATION_CRITERION"
                ? [
                    <CommandItem
                      key={ratesKeyOf(item)}
                      id={ratesKeyOf(item)}
                      label={formatMessage(messages.commandDialog.exchangeRatesOf, {
                        name: item.name,
                      })}
                      mark={<CommandIcon icon={ArrowLeftRight} />}
                    />,
                  ]
                : []),
            ])}
            <CommandItem
              id={ALL_RESULTS_KEY}
              label={formatMessage(messages.commandDialog.allResults, { q: input.trim() })}
              mark={<CommandIcon icon={Search} />}
            />
          </ListBox.Section>
        )}
        {destinations.length > 0 && (
          <ListBox.Section>
            <Header>{messages.commandDialog.destinations}</Header>
            {destinations.map((destination) => (
              <CommandItem
                key={destination.to}
                id={destination.to}
                label={destination.label(messages)}
                mark={<CommandIcon icon={ChevronRight} />}
              />
            ))}
          </ListBox.Section>
        )}
      </ListBox>
    </Autocomplete>
  );
}

/**
 * 一覧の1つの項目。
 * 左から、印・名前と補足・右端の種類の順に並べる。
 */
function CommandItem({
  id,
  label,
  mark,
  detail,
  end,
}: Readonly<{ id: string; label: string; mark: ReactNode; detail?: ReactNode; end?: string }>) {
  return (
    <ListBox.Item id={id} textValue={label}>
      {mark}
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2">
        <span className="wrap-anywhere">{label}</span>
        {detail}
      </span>
      {end !== undefined && <span className="shrink-0 text-[13px] text-muted">{end}</span>}
    </ListBox.Item>
  );
}

/**
 * 検索結果の対象ではない項目の、印の位置に置くアイコン。
 */
function CommandIcon({ icon: Icon }: Readonly<{ icon: LucideIcon }>) {
  return (
    <span aria-hidden="true" className="grid w-5.5 shrink-0 place-items-center text-muted">
      <Icon size={16} />
    </span>
  );
}

/**
 * 検索結果の1件の、一覧の項目のキー。
 * 移動の候補は経路（`/`で始まる）をキーとするため、検索結果の種類とIDのキーと重ならない。
 */
function resultKeyOf(item: SearchResultItem): string {
  return `${item.type}:${item.id}`;
}

/**
 * 評価軸の検索結果の、交換倍率の一覧の項目のキー。
 */
function ratesKeyOf(item: SearchResultItem): string {
  return `EXCHANGE_RATES:${item.id}`;
}
