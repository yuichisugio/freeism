import { and, eq, ne, not, or, type SQL, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { type AnySQLiteColumn, unionAll } from "drizzle-orm/sqlite-core";

import type {
  SearchItemType,
  SearchQuery,
  SearchSort,
  TargetSearchScope,
} from "../../../domain/search/search-request";
import { toRfc3339 } from "../../../domain/time/rfc3339";
import type {
  SearchCriteria,
  SearchRepository,
  SearchResultItem,
  SearchResultPage,
} from "../../../usecases/ports/search-repository";
import { user } from "../schema/auth";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { pointPackage } from "../schema/point-package";
import { latestVersion as latestCriterionVersion } from "./d1-evaluation-criterion-repository";
import { manageableBy } from "./manageable-sql";

/**
 * 種類の並び順。
 * 同順位の項目は、利用者・評価軸・パッケージの順に並べる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#並び順と結果の更新
 */
const TYPE_ORDER = { USER: 0, EVALUATION_CRITERION: 1, POINT_PACKAGE: 2 } as const;

/**
 * D1の`user`・`evaluation_criterion`・`point_package`から、利用者・評価軸・パッケージをまとめて検索する。
 * 種類ごとの問い合わせを`UNION ALL`でつなぎ、並べ替えとページ分けを1回の問い合わせで行う。
 * 対象にしない種類の問い合わせは、条件を偽にして0行にする。
 * 部分一致はLIKEのパターンの50バイトの上限を避けて`instr()`で判定し、英字の大小は両辺の`lower()`でそろえる。
 * 名前順は、保存したNFCの文字列をSQLite標準の`BINARY`の照合順序で比べる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#検索api
 * @see ../../../http/routes/search-routes.worker.test.ts
 */
export class D1SearchRepository implements SearchRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async search(criteria: SearchCriteria): Promise<SearchResultPage> {
    const { users, targets, sort, query, page, pageSize } = criteria;
    if (users === null && targets === null) return { items: [], hasNext: false };
    // 次のページの有無を知るため、1件多く読む。
    const rows = await unionAll(
      this.selectUsers(criteria),
      this.selectCriteria(criteria, targets?.includesCriteria === true ? targets : null),
      this.selectPackages(criteria, targets?.includesPackages === true ? targets : null),
    )
      .orderBy(...orderOf(sort, query))
      .limit(pageSize + 1)
      .offset((page - 1) * pageSize);
    return {
      items: rows.slice(0, pageSize).map(toSearchResultItem),
      hasNext: rows.length > pageSize,
    };
  }

  /**
   * 公開で退会していない利用者を選ぶ問い合わせを作る。
   * 編集できるのは、閲覧者自身のプロフィールだけとする。
   */
  private selectUsers({ query, ids, users, viewerId }: SearchCriteria) {
    return this.db
      .select(
        resultColumns({
          type: "USER",
          id: user.id,
          name: user.name,
          isPublic: sql`1`,
          status: sql`'ACTIVE'`,
          editable: viewerId === null ? sql`0` : sql`${user.id} = ${viewerId}`,
          description: user.description,
          createdAt: user.createdAt,
          query,
        }),
      )
      .from(user)
      .where(
        users === null
          ? sql`0`
          : and(
              eq(user.pointsStatus, "ACTIVE"),
              eq(user.isProfilePublic, true),
              eq(user.isBasicInfoPublic, true),
              commonConditions(user.id, user.name, { query, ids }),
              users.onlyUserId === null ? undefined : eq(user.id, users.onlyUserId),
              users.excludedUserId === null ? undefined : ne(user.id, users.excludedUserId),
            ),
      );
  }

  /**
   * 閲覧できる評価軸を選ぶ問い合わせを作る。
   * 最小単位と分配方式は、最新のバージョンから読む。
   */
  private selectCriteria(criteria: SearchCriteria, scope: TargetSearchScope | null) {
    const editable = manageableBy(this.db, criteria.viewerId, evaluationCriterion.organizationId);
    return this.db
      .select(
        resultColumns({
          type: "EVALUATION_CRITERION",
          id: evaluationCriterion.id,
          name: evaluationCriterion.name,
          isPublic: evaluationCriterion.isPublic,
          status: evaluationCriterion.status,
          editable,
          description: evaluationCriterion.description,
          createdAt: evaluationCriterion.createdAt,
          minimumUnit: evaluationCriterionVersion.minimumUnit,
          transferEnabled: evaluationCriterion.transferEnabled,
          exchangeEnabled: evaluationCriterion.exchangeEnabled,
          buyNowEnabled: evaluationCriterion.buyNowEnabled,
          autoDistributionMode: evaluationCriterionVersion.autoDistributionMode,
          query: criteria.query,
        }),
      )
      .from(evaluationCriterion)
      .innerJoin(
        evaluationCriterionVersion,
        and(
          eq(evaluationCriterionVersion.evaluationCriterionId, evaluationCriterion.id),
          eq(evaluationCriterionVersion.effectiveAt, latestCriterionVersion),
        ),
      )
      .where(targetConditions(evaluationCriterion, editable, criteria, scope));
  }

  /**
   * 閲覧できるパッケージを選ぶ問い合わせを作る。
   */
  private selectPackages(criteria: SearchCriteria, scope: TargetSearchScope | null) {
    const editable = manageableBy(this.db, criteria.viewerId, pointPackage.organizationId);
    return this.db
      .select(
        resultColumns({
          type: "POINT_PACKAGE",
          id: pointPackage.id,
          name: pointPackage.name,
          isPublic: pointPackage.isPublic,
          status: pointPackage.status,
          editable,
          description: pointPackage.description,
          createdAt: pointPackage.createdAt,
          query: criteria.query,
        }),
      )
      .from(pointPackage)
      .where(targetConditions(pointPackage, editable, criteria, scope));
  }
}

// --------------------------------------------------

/**
 * 種類ごとの問い合わせで、結果の列にする値。
 * 評価軸だけが持つ項目は、省くと`NULL`にする。
 */
interface ResultSources {
  type: SearchItemType;
  id: AnySQLiteColumn;
  name: AnySQLiteColumn;
  isPublic: AnySQLiteColumn | SQL;
  status: AnySQLiteColumn | SQL;
  editable: SQL;
  description: AnySQLiteColumn;
  createdAt: AnySQLiteColumn;
  minimumUnit?: AnySQLiteColumn;
  transferEnabled?: AnySQLiteColumn;
  exchangeEnabled?: AnySQLiteColumn;
  buyNowEnabled?: AnySQLiteColumn;
  autoDistributionMode?: AnySQLiteColumn;
  query: SearchQuery | null;
}

/**
 * `UNION ALL`でつなぐ各問い合わせの、そろえた結果の列を作る。
 * 列の値は保存したままの値（真偽は0か1、日時はUnixミリ秒）で読み、`toSearchResultItem`で変換する。
 * 一致の順位は、検索語がなければ0とする。
 * D1の結果の列の順を保つため、整数のような名前にならないよう別名を付ける。
 */
function resultColumns(sources: ResultSources) {
  const nullable = (column: AnySQLiteColumn | undefined) =>
    column === undefined ? sql`NULL` : sql`${column}`;
  return {
    type: sql<SearchItemType>`${sources.type}`.as("type"),
    typeOrder: sql<number>`${TYPE_ORDER[sources.type]}`.as("type_order"),
    id: sql<string>`${sources.id}`.as("id"),
    name: sql<string>`${sources.name}`.as("name"),
    isPublic: sql<number>`${sources.isPublic}`.as("is_public"),
    status: sql<SearchResultItem["status"]>`${sources.status}`.as("status"),
    editable: sql<number>`${sources.editable}`.as("editable"),
    description: sql<string | null>`${sources.description}`.as("description"),
    createdAt: sql<number>`${sources.createdAt}`.as("created_at"),
    minimumUnit: sql<string | null>`${nullable(sources.minimumUnit)}`.as("minimum_unit"),
    transferEnabled: sql<number | null>`${nullable(sources.transferEnabled)}`.as(
      "transfer_enabled",
    ),
    exchangeEnabled: sql<number | null>`${nullable(sources.exchangeEnabled)}`.as(
      "exchange_enabled",
    ),
    buyNowEnabled: sql<number | null>`${nullable(sources.buyNowEnabled)}`.as("buy_now_enabled"),
    autoDistributionMode: sql<
      SearchResultItem["autoDistributionMode"]
    >`${nullable(sources.autoDistributionMode)}`.as("auto_distribution_mode"),
    relevance: sql<number>`${
      sources.query === null ? sql`0` : relevanceOf(sources.id, sources.name, sources.query.text)
    }`.as("relevance"),
  };
}

/**
 * どの種類にも共通の、ID集合と検索語の条件。
 */
function commonConditions(
  id: AnySQLiteColumn,
  name: AnySQLiteColumn,
  { query, ids }: Pick<SearchCriteria, "query" | "ids">,
): SQL | undefined {
  return and(
    ids === null ? undefined : sql`${id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
    query === null ? undefined : matchesAllTerms(id, name, query.terms),
  );
}

/**
 * 評価軸・パッケージの絞り込みの条件。
 * 公開範囲の`ALL`は公開か編集できる項目、`PUBLIC`は公開の項目、`PRIVATE`は編集できる非公開の項目とする。
 * 編集権限の`NOT_EDITABLE`は、公開範囲の条件と合わせて、編集できない公開の項目になる。
 * 対象にしない場合は、偽の条件にする。
 */
function targetConditions(
  table: typeof evaluationCriterion | typeof pointPackage,
  editable: SQL<number>,
  criteria: SearchCriteria,
  scope: TargetSearchScope | null,
): SQL | undefined {
  if (scope === null) return sql`0`;
  const isEditable = sql`${editable} = 1`;
  const visibility = {
    ALL: or(eq(table.isPublic, true), isEditable),
    PUBLIC: eq(table.isPublic, true),
    PRIVATE: and(eq(table.isPublic, false), isEditable),
  }[scope.visibility];
  const permission = {
    ALL: undefined,
    EDITABLE: isEditable,
    NOT_EDITABLE: not(isEditable),
  }[scope.permission];
  return and(
    visibility,
    permission,
    scope.status === null ? undefined : eq(table.status, scope.status),
    commonConditions(table.id, table.name, criteria),
  );
}

/**
 * すべての語が、名前かIDに部分一致する条件。
 * 語の数によらず1つのパラメーターで渡すため、語の配列を`json_each()`で展開する。
 */
function matchesAllTerms(
  id: AnySQLiteColumn,
  name: AnySQLiteColumn,
  terms: readonly string[],
): SQL {
  return sql`NOT EXISTS (
    SELECT 1 FROM json_each(${JSON.stringify(terms)}) AS term
    WHERE instr(lower(${name}), lower(term.value)) = 0
      AND instr(lower(${id}), lower(term.value)) = 0
  )`;
}

/**
 * 入力全体との一致の順位。
 * ID完全一致・名前完全一致・名前前方一致・その他の部分一致の順に小さくする。
 */
function relevanceOf(id: AnySQLiteColumn, name: AnySQLiteColumn, text: string): SQL {
  return sql`CASE
    WHEN lower(${id}) = lower(${text}) THEN 0
    WHEN lower(${name}) = lower(${text}) THEN 1
    WHEN instr(lower(${name}), lower(${text})) = 1 THEN 2
    ELSE 3
  END`;
}

/**
 * 結果の並び順。
 * `RELEVANCE`で検索語が空なら名前順とし、日時順の同時刻は種類・ID順、それ以外の同順位は名前・種類・ID順とする。
 * `UNION ALL`の並び順は、結果の列の別名で指定する。
 */
function orderOf(sort: SearchSort, query: SearchQuery | null): SQL[] {
  const tieBreak = [sql`type_order`, sql`id`];
  if (sort === "CREATED_AT_ASC") return [sql`created_at`, ...tieBreak];
  if (sort === "CREATED_AT_DESC") return [sql`created_at DESC`, ...tieBreak];
  if (sort === "RELEVANCE" && query !== null) return [sql`relevance`, sql`name`, ...tieBreak];
  return [sql`name`, ...tieBreak];
}

/**
 * 結果の列の値を、検索結果の1件へ変換する。
 */
function toSearchResultItem(row: {
  type: SearchItemType;
  id: string;
  name: string;
  isPublic: number;
  status: SearchResultItem["status"];
  editable: number;
  description: string | null;
  createdAt: number;
  minimumUnit: string | null;
  transferEnabled: number | null;
  exchangeEnabled: number | null;
  buyNowEnabled: number | null;
  autoDistributionMode: SearchResultItem["autoDistributionMode"];
}): SearchResultItem {
  const booleanOrNull = (value: number | null) => (value === null ? null : value === 1);
  return {
    type: row.type,
    id: row.id,
    name: row.name,
    isPublic: row.isPublic === 1,
    status: row.status,
    editable: row.editable === 1,
    description: row.description,
    createdAt: toRfc3339(row.createdAt),
    minimumUnit: row.minimumUnit,
    transferEnabled: booleanOrNull(row.transferEnabled),
    exchangeEnabled: booleanOrNull(row.exchangeEnabled),
    buyNowEnabled: booleanOrNull(row.buyNowEnabled),
    autoDistributionMode: row.autoDistributionMode,
  };
}
