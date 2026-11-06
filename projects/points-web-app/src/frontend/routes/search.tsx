import { Button, Checkbox, CheckboxGroup, Label, SearchField } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { SEARCH_ITEM_TYPES, type SearchBody } from "../../shared/contracts/search";
import {
  SEARCH_PERMISSION_FILTERS,
  SEARCH_SORTS,
  SEARCH_STATUS_FILTERS,
  SEARCH_VISIBILITY_FILTERS,
} from "../../shared/schemas/search";
import { FilterSelect } from "../components/filter-select";
import { LoadState } from "../components/load-state";
import { PageLayout } from "../components/page-layout";
import { PageNavigation } from "../components/page-navigation";
import {
  SearchResultActions,
  SearchResultDetails,
  SearchResultLink,
} from "../components/search-result";
import { useMessages } from "../i18n/messages";
import { apiQueryOptions } from "../query/api-query";
import { searchChoiceOf, searchChoicesOf, searchPageOf, searchTextOf } from "../search-params";

/**
 * 検索条件の選択肢の並び。
 * 先頭を既定値とする。
 */
type ConditionChoices = readonly [string, ...string[]];

/**
 * 既定値（選択肢の先頭）を除いた検索条件の値。
 * 既定値はURLに書かず、APIへも送らない。
 */
type NonDefaultCondition<TChoices extends ConditionChoices> = TChoices extends readonly [
  string,
  ...infer TRest extends string[],
]
  ? TRest[number]
  : never;

/**
 * クエリの値を、既定値でない検索条件として読む。
 * 選択肢にない値と既定値（選択肢の先頭）は`undefined`とする。
 */
function conditionOf<const TChoices extends ConditionChoices>(
  value: unknown,
  choices: TChoices,
): NonDefaultCondition<TChoices> | undefined {
  const choice = searchChoiceOf(value, choices);
  return choice === choices[0] ? undefined : (choice as NonDefaultCondition<TChoices> | undefined);
}

/**
 * 検索の画面のクエリ。
 * 既定の条件（すべて・初期の並び順・1ページ目）はURLに書かない。
 */
interface SearchPageSearch {
  q?: string;
  types?: (typeof SEARCH_ITEM_TYPES)[number][];
  status?: NonDefaultCondition<typeof SEARCH_STATUS_FILTERS>;
  visibility?: NonDefaultCondition<typeof SEARCH_VISIBILITY_FILTERS>;
  permission?: NonDefaultCondition<typeof SEARCH_PERMISSION_FILTERS>;
  sort?: NonDefaultCondition<typeof SEARCH_SORTS>;
  page?: number;
}

export const Route = createFileRoute("/search")({
  validateSearch: (search): SearchPageSearch => {
    const q = searchTextOf(search.q)?.trim();
    return {
      q: q === "" ? undefined : q,
      types: searchChoicesOf(search.types, SEARCH_ITEM_TYPES),
      status: conditionOf(search.status, SEARCH_STATUS_FILTERS),
      visibility: conditionOf(search.visibility, SEARCH_VISIBILITY_FILTERS),
      permission: conditionOf(search.permission, SEARCH_PERMISSION_FILTERS),
      sort: conditionOf(search.sort, SEARCH_SORTS),
      page: searchPageOf(search.page),
    };
  },
  component: SearchPage,
});

/**
 * 検索の1ページの件数。
 */
const SEARCH_PAGE_SIZE = 20;

/**
 * 検索の画面。
 * 利用者・評価軸・パッケージを混ぜた結果を20件ずつ表示し、種類・利用状態・公開範囲・編集権限で絞り込み、並び順を選べる。
 * 検索語・絞り込み・並び順・ページは画面のURLへ書き、詳細から戻ったときや再読み込みで復元する。
 * 条件を変えたら最初のページへ戻す。
 * ログイン中は本人のセッションを送り、本人が編集できる非公開の評価軸・パッケージと編集可否を表示する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#検索画面の一覧と絞り込み
 * @see ./search.test.tsx
 */
function SearchPage() {
  const messages = useMessages();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const results = useQuery(
    apiQueryOptions<SearchBody>({
      path: "/search",
      body: {
        q: search.q,
        types: search.types,
        statusFilter: search.status,
        visibilityFilter: search.visibility,
        permissionFilter: search.permission,
        sort: search.sort,
        page: search.page ?? 1,
        pageSize: SEARCH_PAGE_SIZE,
      },
      access: "session",
    }),
  );
  // 検索の条件を変えたら、最初のページへ戻す。
  const changeConditions = (conditions: Omit<SearchPageSearch, "page">) =>
    void navigate({ search: (previous) => ({ ...previous, ...conditions, page: undefined }) });
  return (
    <PageLayout title={messages.pageTitles.search}>
      <div className="mt-4 flex flex-col gap-4">
        <SearchInput q={search.q} onSubmit={(q) => changeConditions({ q })} />
        <CheckboxGroup
          value={search.types ?? []}
          onChange={(values) =>
            changeConditions({ types: searchChoicesOf(values, SEARCH_ITEM_TYPES) })
          }
          className="flex flex-wrap gap-4"
        >
          <Label>{messages.search.types}</Label>
          {SEARCH_ITEM_TYPES.map((type) => (
            <Checkbox key={type} value={type}>
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                {messages.targets.types[type]}
              </Checkbox.Content>
            </Checkbox>
          ))}
        </CheckboxGroup>
        <div className="flex flex-wrap gap-4">
          <ConditionSelect
            label={messages.search.status}
            choices={SEARCH_STATUS_FILTERS}
            labels={messages.search.statuses}
            value={search.status}
            onChange={(status) => changeConditions({ status })}
          />
          <ConditionSelect
            label={messages.search.visibility}
            choices={SEARCH_VISIBILITY_FILTERS}
            labels={messages.search.visibilities}
            value={search.visibility}
            onChange={(visibility) => changeConditions({ visibility })}
          />
          <ConditionSelect
            label={messages.search.permission}
            choices={SEARCH_PERMISSION_FILTERS}
            labels={messages.search.permissions}
            value={search.permission}
            onChange={(permission) => changeConditions({ permission })}
          />
          <ConditionSelect
            label={messages.search.sort}
            choices={SEARCH_SORTS}
            labels={messages.search.sorts}
            value={search.sort}
            onChange={(sort) => changeConditions({ sort })}
          />
        </div>
        <LoadState
          query={results}
          isEmpty={({ data }) => data.length === 0}
          empty={<p>{messages.search.empty}</p>}
        >
          {({ data, meta }) => (
            <>
              <ul className="divide-y divide-separator">
                {data.map((item) => (
                  <li key={`${item.type} ${item.id}`} className="flex flex-col gap-1 py-2">
                    <SearchResultLink item={item} />
                    <SearchResultDetails item={item} />
                    {item.description !== null && item.description !== "" && (
                      <p className="line-clamp-2 text-sm">{item.description}</p>
                    )}
                    <SearchResultActions item={item} />
                  </li>
                ))}
              </ul>
              <PageNavigation
                meta={meta}
                onChange={(page) =>
                  void navigate({
                    search: (previous) => ({ ...previous, page: page === 1 ? undefined : page }),
                  })
                }
              />
            </>
          )}
        </LoadState>
      </div>
    </PageLayout>
  );
}

/**
 * 検索語の入力欄。
 * 入力中は画面のURLを変えず、Enterか検索のボタンで検索語を確定する。
 * URLの検索語が変わったら、入力欄の内容を合わせる。
 */
function SearchInput({
  q,
  onSubmit,
}: Readonly<{ q: string | undefined; onSubmit: (q: string | undefined) => void }>) {
  const messages = useMessages();
  const [input, setInput] = useState(q ?? "");
  // 検索語が外から変わったら（ヘッダーの検索から移った場合や「戻る」など）、入力欄を合わせる。
  // 作り直さずに描画中に状態を合わせ、入力欄のフォーカスを保つ。
  const [syncedQ, setSyncedQ] = useState(q);
  if (q !== syncedQ) {
    setSyncedQ(q);
    setInput(q ?? "");
  }
  const submit = () => onSubmit(input.trim() === "" ? undefined : input.trim());
  return (
    <div className="flex items-end gap-2">
      <SearchField value={input} onChange={setInput} onSubmit={submit} className="flex-1">
        <Label>{messages.search.query}</Label>
        <SearchField.Group>
          <SearchField.SearchIcon />
          <SearchField.Input placeholder={messages.search.placeholder} />
          <SearchField.ClearButton />
        </SearchField.Group>
      </SearchField>
      <Button onPress={submit}>{messages.search.submit}</Button>
    </div>
  );
}

/**
 * 1つの検索条件の選択欄。
 * 選択肢の先頭を既定値とし、既定値を選んだら条件を`undefined`にしてURLから外す。
 */
function ConditionSelect<const TChoices extends ConditionChoices>({
  label,
  choices,
  labels,
  value,
  onChange,
}: Readonly<{
  label: string;
  choices: TChoices;
  labels: Record<TChoices[number], string>;
  value: NonDefaultCondition<TChoices> | undefined;
  onChange: (value: NonDefaultCondition<TChoices> | undefined) => void;
}>) {
  return (
    <FilterSelect
      label={label}
      value={value ?? choices[0]}
      options={choices.map((choice: TChoices[number]) => ({
        value: choice,
        label: labels[choice],
      }))}
      onChange={(choice) => onChange(conditionOf(choice, choices))}
    />
  );
}
