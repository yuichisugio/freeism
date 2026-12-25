import {
  parseSearchQuery,
  type SearchRequest,
  targetSearchScope,
  userSearchScope,
} from "../../domain/search/search-request";
import type { SearchRepository, SearchResultPage } from "../ports/search-repository";

/**
 * 閲覧者が見られる利用者・評価軸・パッケージを検索し、指定したページを返す。
 * 非公開のプロフィールは、本人や管理者が検索しても、IDを指定しても返さない。
 * 非公開の評価軸・パッケージは、閲覧者が管理できるものだけを返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検索api
 * @see ../../http/routes/search-routes.worker.test.ts
 */
export function searchItems(
  searchRepository: SearchRepository,
  { request, viewerId }: { request: SearchRequest; viewerId: string | null },
): Promise<SearchResultPage> {
  return searchRepository.search({
    query: parseSearchQuery(request.q),
    ids: request.ids ?? null,
    users: userSearchScope(request, viewerId),
    targets: targetSearchScope(request, viewerId),
    viewerId,
    sort: request.sort,
    page: request.page,
    pageSize: request.pageSize,
  });
}
