/**
 * 検索の対象の種類。
 */
export type SearchItemType = "USER" | "EVALUATION_CRITERION" | "POINT_PACKAGE";

/**
 * 検索の並び順。
 * `RELEVANCE`は一致の順位、`NAME`は名前順、`CREATED_AT_*`は登録・作成日時の順とする。
 */
export type SearchSort = "RELEVANCE" | "NAME" | "CREATED_AT_ASC" | "CREATED_AT_DESC";

/**
 * 検証済みの検索の条件。
 * `q`は前後の空白を除いてNFCへ正規化した検索語とし、空文字は検索語なしを表す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検索api
 */
export interface SearchRequest {
  q: string;
  types?: SearchItemType[];
  ids?: string[];
  statusFilter: "ALL" | "ACTIVE" | "INACTIVE";
  visibilityFilter: "ALL" | "PUBLIC" | "PRIVATE";
  permissionFilter: "ALL" | "EDITABLE" | "NOT_EDITABLE";
  sort: SearchSort;
  page: number;
  pageSize: number;
}

/**
 * 照合に使う検索語。
 * `text`は一致の順位に使う入力全体、`terms`はすべてが名前かIDに部分一致する必要がある語とする。
 */
export interface SearchQuery {
  text: string;
  terms: string[];
}

/**
 * 利用者を検索するときの、閲覧者との関係による絞り込み。
 * `onlyUserId`はその利用者だけ、`excludedUserId`はその利用者以外に絞る。
 */
export interface UserSearchScope {
  onlyUserId: string | null;
  excludedUserId: string | null;
}

/**
 * 評価軸・パッケージを検索するときの範囲。
 * `status`が`null`なら利用状態で絞り込まない。
 * 公開範囲と編集権限は、閲覧者がその対象を管理できるか（対象の管理者か`appAdmin`か）で判定する。
 */
export interface TargetSearchScope {
  includesCriteria: boolean;
  includesPackages: boolean;
  status: "ACTIVE" | "INACTIVE" | null;
  visibility: SearchRequest["visibilityFilter"];
  permission: SearchRequest["permissionFilter"];
}

/**
 * 検索語を、全角・半角の空白で区切った語へ分ける。
 * 検索語が空なら`null`を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検索対象と表示範囲
 */
export function parseSearchQuery(q: string): SearchQuery | null {
  return q === "" ? null : { text: q, terms: q.split(/\s+/u) };
}

/**
 * 検索の条件と閲覧者から、利用者を検索する範囲を決める。
 * 利用者は公開で稼働中の項目として扱い、停止中のみ・非公開のみでは対象にしない。
 * 利用者が編集できるのは自分のプロフィールだけとし、未ログインの`EDITABLE`では対象にしない。
 * 利用者を対象にしない場合は`null`を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検索画面の一覧と絞り込み
 */
export function userSearchScope(
  { types, statusFilter, visibilityFilter, permissionFilter }: SearchRequest,
  viewerId: string | null,
): UserSearchScope | null {
  if (types !== undefined && !types.includes("USER")) return null;
  if (statusFilter === "INACTIVE" || visibilityFilter === "PRIVATE") return null;
  if (permissionFilter === "EDITABLE") {
    return viewerId === null ? null : { onlyUserId: viewerId, excludedUserId: null };
  }
  if (permissionFilter === "NOT_EDITABLE") return { onlyUserId: null, excludedUserId: viewerId };
  return { onlyUserId: null, excludedUserId: null };
}

/**
 * 検索の条件と閲覧者から、評価軸・パッケージを検索する範囲を決める。
 * 未ログインの閲覧者はどの対象も管理できないため、`PRIVATE`・`EDITABLE`では対象にしない。
 * 評価軸もパッケージも対象にしない場合は`null`を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検索画面の一覧と絞り込み
 */
export function targetSearchScope(
  { types, statusFilter, visibilityFilter, permissionFilter }: SearchRequest,
  viewerId: string | null,
): TargetSearchScope | null {
  const includesCriteria = types === undefined || types.includes("EVALUATION_CRITERION");
  const includesPackages = types === undefined || types.includes("POINT_PACKAGE");
  if (!includesCriteria && !includesPackages) return null;
  if (viewerId === null && (visibilityFilter === "PRIVATE" || permissionFilter === "EDITABLE")) {
    return null;
  }
  return {
    includesCriteria,
    includesPackages,
    status: statusFilter === "ALL" ? null : statusFilter,
    visibility: visibilityFilter,
    permission: permissionFilter,
  };
}
