import type {
  SearchItemType,
  SearchQuery,
  SearchSort,
  TargetSearchScope,
  UserSearchScope,
} from "../../domain/search/search-request";

/**
 * 保存先で絞り込み・並べ替え・ページ分けを行う、検索の条件。
 * 種類ごとの範囲が`null`なら、その種類を対象にしない。
 * 未ログインの閲覧者は`viewerId`を`null`とする。
 */
export interface SearchCriteria {
  query: SearchQuery | null;
  ids: readonly string[] | null;
  users: UserSearchScope | null;
  targets: TargetSearchScope | null;
  viewerId: string | null;
  sort: SearchSort;
  page: number;
  pageSize: number;
}

/**
 * 検索結果の1件。
 * 利用者は公開で稼働中の項目とし、評価軸だけが持つ項目は評価軸以外で`null`とする。
 * 評価軸の最小単位と分配方式は、最新のバージョンの値とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1search
 */
export interface SearchResultItem {
  type: SearchItemType;
  id: string;
  name: string;
  isPublic: boolean;
  status: "ACTIVE" | "INACTIVE";
  editable: boolean;
  description: string | null;
  createdAt: string;
  minimumUnit: string | null;
  transferEnabled: boolean | null;
  exchangeEnabled: boolean | null;
  buyNowEnabled: boolean | null;
  autoDistributionMode: "OWN_SHARE" | "ADDITIONAL_ISSUANCE" | null;
}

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
