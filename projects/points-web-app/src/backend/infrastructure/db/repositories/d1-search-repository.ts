import { and, asc, desc, eq, ne, type SQL, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { SearchQuery, SearchSort } from "../../../domain/search/search-request";
import type {
  SearchCriteria,
  SearchRepository,
  SearchResultPage,
  UserSearchResult,
} from "../../../usecases/ports/search-repository";
import { user } from "../schema/auth";

/**
 * 検索の結果として読む、`user`の列。
 */
const userResultColumns = {
  id: user.id,
  name: user.name,
  description: user.description,
  createdAt: user.createdAt,
};

/**
 * D1の`user`から、利用者を検索する。
 * 評価軸・パッケージの表はまだないため、利用者だけを対象にする。
 * 部分一致はLIKEのパターンの50バイトの上限を避けて`instr()`で判定し、英字の大小は両辺の`lower()`でそろえる。
 * 名前順は、保存したNFCの文字列をSQLite標準の`BINARY`の照合順序で比べる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#検索api
 * @see ../../../http/routes/search-routes.worker.test.ts
 */
export class D1SearchRepository implements SearchRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async search({
    query,
    ids,
    users,
    viewerId,
    sort,
    page,
    pageSize,
  }: SearchCriteria): Promise<SearchResultPage> {
    if (users === null) return { items: [], hasNext: false };
    // 次のページの有無を知るため、1件多く読む。
    const rows = await this.db
      .select(userResultColumns)
      .from(user)
      .where(
        and(
          eq(user.pointsStatus, "ACTIVE"),
          eq(user.isProfilePublic, true),
          eq(user.isBasicInfoPublic, true),
          ids === null
            ? undefined
            : sql`${user.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
          query === null ? undefined : matchesAllTerms(query.terms),
          users.onlyUserId === null ? undefined : eq(user.id, users.onlyUserId),
          users.excludedUserId === null ? undefined : ne(user.id, users.excludedUserId),
        ),
      )
      .orderBy(...userOrderOf(sort, query))
      .limit(pageSize + 1)
      .offset((page - 1) * pageSize);
    return {
      items: rows.slice(0, pageSize).map((row) => toUserSearchResult(row, viewerId)),
      hasNext: rows.length > pageSize,
    };
  }
}

// --------------------------------------------------

/**
 * すべての語が、利用者の名前かIDに部分一致する条件。
 * 語の数によらず1つのパラメーターで渡すため、語の配列を`json_each()`で展開する。
 */
function matchesAllTerms(terms: readonly string[]): SQL {
  return sql`NOT EXISTS (
    SELECT 1 FROM json_each(${JSON.stringify(terms)}) AS term
    WHERE instr(lower(${user.name}), lower(term.value)) = 0
      AND instr(lower(${user.id}), lower(term.value)) = 0
  )`;
}

/**
 * 入力全体との一致の順位。
 * ID完全一致・名前完全一致・名前前方一致・その他の部分一致の順に小さくする。
 */
function relevanceOf(text: string): SQL {
  return sql`CASE
    WHEN lower(${user.id}) = lower(${text}) THEN 0
    WHEN lower(${user.name}) = lower(${text}) THEN 1
    WHEN instr(lower(${user.name}), lower(${text})) = 1 THEN 2
    ELSE 3
  END`;
}

/**
 * 利用者の並び順。
 * `RELEVANCE`で検索語が空なら名前順とし、日時順の同時刻はID順、それ以外の同順位は名前・ID順とする。
 */
function userOrderOf(sort: SearchSort, query: SearchQuery | null): SQL[] {
  if (sort === "CREATED_AT_ASC") return [asc(user.createdAt), asc(user.id)];
  if (sort === "CREATED_AT_DESC") return [desc(user.createdAt), asc(user.id)];
  if (sort === "RELEVANCE" && query !== null) {
    return [asc(relevanceOf(query.text)), asc(user.name), asc(user.id)];
  }
  return [asc(user.name), asc(user.id)];
}

/**
 * 検索した利用者の行を、検索結果の1件へ変換する。
 * 編集できるのは、閲覧者自身のプロフィールだけとする。
 */
function toUserSearchResult(
  row: { id: string; name: string; description: string; createdAt: Date },
  viewerId: string | null,
): UserSearchResult {
  return {
    type: "USER",
    id: row.id,
    name: row.name,
    isPublic: true,
    status: "ACTIVE",
    editable: row.id === viewerId,
    description: row.description,
    createdAt: row.createdAt.toISOString(),
    minimumUnit: null,
    transferEnabled: null,
    exchangeEnabled: null,
    buyNowEnabled: null,
    autoDistributionMode: null,
  };
}
