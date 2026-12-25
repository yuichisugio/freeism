import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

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
import { EmptyNotice, Row, RowList } from "../components/row-list";
import { SearchInput } from "../components/search-input";
import {
  SearchResultActions,
  SearchResultDetails,
  SearchResultLink,
  SearchResultMark,
} from "../components/search-result";
import { TypeFilter } from "../components/type-filter";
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
      <div className="flex flex-col gap-3.5">
        <SearchInput
          q={search.q}
          label={messages.search.query}
          placeholder={messages.search.placeholder}
          submitLabel={messages.search.submit}
          onSubmit={(q) => changeConditions({ q })}
        />
        <TypeFilter
          label={messages.search.types}
          types={SEARCH_ITEM_TYPES}
          labels={messages.targets.types}
          value={search.types}
          onChange={(values) =>
            changeConditions({ types: searchChoicesOf(values, SEARCH_ITEM_TYPES) })
          }
        />
        <div className="mb-1 grid grid-cols-2 gap-3 lg:grid-cols-4">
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
          empty={<EmptyNotice>{messages.search.empty}</EmptyNotice>}
        >
          {({ data, meta }) => (
            <>
              <RowList>
                {data.map((item) => (
                  <Row
                    key={`${item.type} ${item.id}`}
                    mark={<SearchResultMark item={item} />}
                    detail={
                      item.description ? (
                        <p className="line-clamp-2">{item.description}</p>
                      ) : undefined
                    }
                    end={
                      <>
                        <SearchResultActions item={item} />
                        <span className="text-[13px] text-muted">
                          {messages.targets.types[item.type]}
                        </span>
                      </>
                    }
                  >
                    <SearchResultLink item={item} />
                    <SearchResultDetails item={item} />
                  </Row>
                ))}
              </RowList>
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
 * 1つの検索条件の選択欄。
 * 既定の選択肢の「すべて」だけでは何の条件か分からないため、名前を上に示す。
 * 読み上げの名前は選択欄が持つため、上の名前は読み上げに含めない。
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
    <div className="flex min-w-0 flex-col gap-1">
      <span aria-hidden="true" className="text-[13px] text-muted">
        {label}
      </span>
      <FilterSelect
        label={label}
        value={value ?? choices[0]}
        options={choices.map((choice: TChoices[number]) => ({
          value: choice,
          label: labels[choice],
        }))}
        onChange={(choice) => onChange(conditionOf(choice, choices))}
      />
    </div>
  );
}
