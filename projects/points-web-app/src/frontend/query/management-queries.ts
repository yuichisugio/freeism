import type { EvaluationCriterionBody } from "../../shared/contracts/evaluation-criterion";
import type { OAuthClient } from "../../shared/contracts/oauth-clients";
import type { PointPackageBody } from "../../shared/contracts/point-package";
import type { SearchBody, SearchResultItem } from "../../shared/contracts/search";
import type { PageBody } from "../../shared/contracts/success-body";
import { POINT_PACKAGE_COMPONENT_LIMIT } from "../../shared/schemas/managed-target";
import { apiQueryOptions } from "./api-query";

/**
 * 管理画面と管理対象の一覧の取得。
 * 公開画面と同じ取得APIに本人のセッションを付け、管理者には非公開の対象・人物・構成要素のIDも返させる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#httpとapi
 */

// --------------------------------------------------

/**
 * 管理対象の一覧の1ページの件数。
 */
const MANAGED_PAGE_SIZE = 20;

/**
 * 本人が管理できる評価軸・パッケージの1ページの取得。
 * 検索APIに種類と`permissionFilter: "EDITABLE"`を指定し、作成の新しい順に20件ずつ求める。
 * ページを移る間は、前のページを表示し続ける。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除のapi
 */
export function editableTargetsQueryOptions(
  type: Exclude<SearchResultItem["type"], "USER">,
  page: number,
) {
  return apiQueryOptions<SearchBody>({
    path: "/search",
    body: {
      types: [type],
      permissionFilter: "EDITABLE",
      sort: "CREATED_AT_DESC",
      page,
      pageSize: MANAGED_PAGE_SIZE,
    },
    access: "session",
    keepPreviousPage: true,
  });
}

/**
 * 管理画面の評価軸の詳細と、月別評価方式の1ページの取得。
 * 月別評価方式のページ送り・対象月の絞り込みの間は、前のページを表示し続ける。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionid
 */
export function managedCriterionQueryOptions(
  evaluationCriterionId: string,
  { page = 1, month }: { page?: number; month?: string } = {},
) {
  return apiQueryOptions<EvaluationCriterionBody>({
    path: `/evaluation-criteria/${encodeURIComponent(evaluationCriterionId)}`,
    body: { page, evaluationMonth: month },
    access: "session",
    keepPreviousPage: true,
  });
}

/**
 * 管理画面のパッケージの詳細の取得。
 * 全構成を置き換える編集のため、直接の構成要素を上限の1,000件まで一度に求める。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1point-packagespointpackageid
 */
export function managedPackageQueryOptions(pointPackageId: string) {
  return apiQueryOptions<PointPackageBody>({
    path: `/point-packages/${encodeURIComponent(pointPackageId)}`,
    body: { pageSize: POINT_PACKAGE_COMPONENT_LIMIT },
    access: "session",
  });
}

/**
 * 本人が管理するOAuthクライアントの1ページの取得。
 * 登録の新しい順に20件ずつ求め、全体管理者には全てのクライアントを返す。
 * ページを移る間は、前のページを表示し続ける。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1oauth-clients
 */
export function oauthClientsQueryOptions(page: number) {
  return apiQueryOptions<PageBody<OAuthClient>>({
    path: "/oauth-clients",
    body: { page: page === 1 ? undefined : page },
    access: "session",
    keepPreviousPage: true,
  });
}
