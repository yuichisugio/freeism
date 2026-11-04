import type { SearchQuery, SearchSort, UserSearchScope } from "../../domain/search/search-request";

/**
 * 保存先で絞り込み・並べ替え・ページ分けを行う、検索の条件。
 * 種類ごとの範囲が`null`なら、その種類を対象にしない。
 * 未ログインの閲覧者は`viewerId`を`null`とする。
 */
export interface SearchCriteria {
  query: SearchQuery | null;
  ids: readonly string[] | null;
  users: UserSearchScope | null;
  viewerId: string | null;
  sort: SearchSort;
  page: number;
  pageSize: number;
}

/**
 * 利用者の検索結果。
 * 利用者は公開で稼働中の項目とし、評価軸だけが持つ項目は`null`とする。
 */
export interface UserSearchResult {
  type: "USER";
  id: string;
  name: string;
  isPublic: true;
  status: "ACTIVE";
  editable: boolean;
  description: string;
  createdAt: string;
  minimumUnit: null;
  transferEnabled: null;
  exchangeEnabled: null;
  buyNowEnabled: null;
  autoDistributionMode: null;
}

/**
 * 検索結果の1件。
 */
export type SearchResultItem = UserSearchResult;

/**
 * 検索結果の1ページと、次のページの有無。
 */
export interface SearchResultPage {
  items: SearchResultItem[];
  hasNext: boolean;
}

/**
 * 利用者・評価軸・パッケージをまとめて検索する保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検索api
 */
export interface SearchRepository {
  /**
   * 条件を満たす項目を並べ替え、指定したページを返す。
   */
  search(criteria: SearchCriteria): Promise<SearchResultPage>;
}
