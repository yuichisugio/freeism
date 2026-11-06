import { and, desc, eq, or, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";

import type {
  ExchangeRate,
  ExchangeRateChange,
  ExchangeRateDirection,
  ExchangeRatePair,
} from "../../../domain/exchange-rates/exchange-rate";
import type { IdempotencyResult } from "../../../domain/idempotency/idempotency-result";
import type {
  ExchangeRateCriterion,
  ExchangeRateListing,
  ExchangeRateRepository,
} from "../../../usecases/ports/exchange-rate-repository";
import { evaluationCriterion } from "../schema/evaluation-criterion";
import { exchangeRate } from "../schema/exchange-rate";
import { isNotNullViolation } from "../d1-errors";
import { saveIdempotencyResultQueries } from "./d1-idempotency-result-repository";
import { manageableBy } from "./manageable-sql";

/**
 * D1の`exchange_rate`を保存先とする、交換倍率の保存先。
 * D1の1つの問い合わせのbindパラメーターの上限（100個）を超えないよう、複数のIDはJSONの配列1つで渡す。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../http/routes/exchange-rate-routes.worker.test.ts
 * @see ./d1-exchange-rate-repository.worker.test.ts
 */
export class D1ExchangeRateRepository implements ExchangeRateRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async findCriteria(
    ids: readonly string[],
    viewerId: string | null,
  ): Promise<Map<string, ExchangeRateCriterion>> {
    const criterion = criterionAlias("criterion");
    const rows = await this.db
      .select(this.criterionColumns(criterion, viewerId))
      .from(criterion)
      .where(sql`${criterion.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`);
    return new Map(rows.map((row) => [row.id, row]));
  }

  async findRates(pairs: readonly ExchangeRatePair[]): Promise<ExchangeRate[]> {
    return selectExchangeRates(this.db, pairs);
  }

  async listByCriterion(
    evaluationCriterionId: string,
    viewerId: string | null,
    {
      direction,
      offset,
      limit,
    }: { direction?: ExchangeRateDirection; offset: number; limit: number },
  ): Promise<ExchangeRateListing[]> {
    const source = criterionAlias("source");
    const target = criterionAlias("target");
    const sourceColumns = this.criterionColumns(source, viewerId);
    const targetColumns = this.criterionColumns(target, viewerId);
    const isOutgoing = eq(exchangeRate.sourceEvaluationCriterionId, evaluationCriterionId);
    const isIncoming = eq(exchangeRate.targetEvaluationCriterionId, evaluationCriterionId);
    const directionCondition = { SOURCE: isOutgoing, TARGET: isIncoming };
    const counterpart = (column: "name" | "id") =>
      sql`CASE WHEN ${isOutgoing} THEN ${target[column]} ELSE ${source[column]} END`;
    return this.db
      .select({
        sourceEvaluationCriterionId: exchangeRate.sourceEvaluationCriterionId,
        targetEvaluationCriterionId: exchangeRate.targetEvaluationCriterionId,
        multiplier: exchangeRate.multiplier,
        status: exchangeRate.status,
        version: exchangeRate.version,
        source: sourceColumns,
        target: targetColumns,
      })
      .from(exchangeRate)
      .innerJoin(source, eq(source.id, exchangeRate.sourceEvaluationCriterionId))
      .innerJoin(target, eq(target.id, exchangeRate.targetEvaluationCriterionId))
      .where(
        and(
          direction === undefined ? or(isOutgoing, isIncoming) : directionCondition[direction],
          or(source.isPublic, sourceColumns.manageable),
          or(target.isPublic, targetColumns.manageable),
        ),
      )
      .orderBy(counterpart("name"), counterpart("id"), desc(isOutgoing))
      .limit(limit)
      .offset(offset);
  }

  async apply(
    changes: readonly ExchangeRateChange[],
    now: number,
    result?: IdempotencyResult,
  ): Promise<boolean> {
    const [first, ...rest] = [
      ...changes.flatMap((change) =>
        change.operation === "SAVE"
          ? [exchangeRateSaveQuery(this.db, change, now)]
          : this.deleteQueries(change),
      ),
      ...(result === undefined ? [] : saveIdempotencyResultQueries(this.db, result)),
    ];
    try {
      await this.db.batch([first!, ...rest]);
      return true;
    } catch (error) {
      if (isNotNullViolation(error, "exchange_rate.version")) return false;
      throw error;
    }
  }

  /**
   * 評価軸の表示の列と、閲覧者がその軸を管理できるか（管理者か`appAdmin`か）の式。
   * 未ログインの閲覧者は、どの軸も管理できない。
   */
  private criterionColumns(criterion: CriterionAlias, viewerId: string | null) {
    const manageable = manageableBy(this.db, viewerId, criterion.organizationId);
    return {
      id: criterion.id,
      name: criterion.name,
      isPublic: criterion.isPublic,
      exchangeEnabled: criterion.exchangeEnabled,
      manageable: manageable.mapWith(Boolean),
    };
  }

  /**
   * 1つの方向の完全削除の文。
   * 削除の前に、確定の時点の`version`が`expectedVersion`と違えばNOT NULLの違反でbatch全体を取り消す。
   * 検証の後にほかの要求が消した行は、そのまま消えた状態とする。
   */
  private deleteQueries(
    change: Extract<ExchangeRateChange, { operation: "DELETE" }>,
  ): BatchItem<"sqlite">[] {
    const isPair = isPairOf(change);
    return [
      this.db
        .update(exchangeRate)
        .set({ version: nextVersionIf(change.expectedVersion) })
        .where(isPair),
      this.db.delete(exchangeRate).where(isPair),
    ];
  }
}

// --------------------------------------------------

/**
 * 指定した方向のうち、保存済みの交換倍率を読む問い合わせを作る。
 * 方向の数によらず1つのパラメーターで渡すため、方向の配列を`json_each()`で展開する。
 * 交換倍率の変更の検証と、設定復元の読み出しで使う。
 */
export function selectExchangeRates(db: DrizzleD1Database, pairs: readonly ExchangeRatePair[]) {
  const pairList = JSON.stringify(
    pairs.map((pair) => [pair.sourceEvaluationCriterionId, pair.targetEvaluationCriterionId]),
  );
  return db
    .select({
      sourceEvaluationCriterionId: exchangeRate.sourceEvaluationCriterionId,
      targetEvaluationCriterionId: exchangeRate.targetEvaluationCriterionId,
      multiplier: exchangeRate.multiplier,
      status: exchangeRate.status,
      version: exchangeRate.version,
    })
    .from(exchangeRate)
    .where(
      sql`(${exchangeRate.sourceEvaluationCriterionId}, ${exchangeRate.targetEvaluationCriterionId}) IN (SELECT value ->> 0, value ->> 1 FROM json_each(${pairList}))`,
    );
}

/**
 * 1つの方向の作成・更新の文を作る。
 * 行がある場合は、確定の時点の`version`が`expectedVersion`と違えば`version`をNULLにし、NOT NULLの違反でbatch全体を取り消す。
 * 新規作成で行が既にある場合も、同じ違反になる。
 * 更新では挿入する`version`を既存の行から求めるため、検証の後にほかの要求が行を消した場合もNULLになり、同じ違反になる。
 * 交換倍率のまとめての変更と、設定復元の確定で使う。
 */
export function exchangeRateSaveQuery(
  db: DrizzleD1Database,
  change: Extract<ExchangeRateChange, { operation: "SAVE" }>,
  now: number,
): BatchItem<"sqlite"> {
  const { multiplier, status, expectedVersion } = change;
  const insertedVersion =
    expectedVersion === null
      ? 1
      : sql`(SELECT ${expectedVersion + 1} FROM ${exchangeRate} WHERE ${isPairOf(change)})`;
  return db
    .insert(exchangeRate)
    .values({
      sourceEvaluationCriterionId: change.sourceEvaluationCriterionId,
      targetEvaluationCriterionId: change.targetEvaluationCriterionId,
      multiplier,
      status,
      version: insertedVersion,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [exchangeRate.sourceEvaluationCriterionId, exchangeRate.targetEvaluationCriterionId],
      set: { multiplier, status, version: nextVersionIf(expectedVersion), updatedAt: now },
    });
}

/**
 * 1つの方向の、現在の`version`が`expectedVersion`と違えば`version`をNULLにする文を作る。
 * 内容を変えない方向の`version`を照らし、NOT NULLの違反で同じbatchの全部の変更を取り消す。
 * 設定復元の確定で使う。
 */
export function exchangeRateVersionGuardQuery(
  db: DrizzleD1Database,
  pair: ExchangeRatePair,
  expectedVersion: number,
): BatchItem<"sqlite"> {
  return db
    .update(exchangeRate)
    .set({
      version: sql`CASE WHEN ${exchangeRate.version} = ${expectedVersion} THEN ${exchangeRate.version} END`,
    })
    .where(isPairOf(pair));
}

/**
 * 評価軸の表の別名を作る。
 * 一覧では交換元・交換先の2つを結合するため、列の式を共通にできるよう評価軸の表はいつも別名で使う。
 */
function criterionAlias(name: string) {
  return alias(evaluationCriterion, name);
}

type CriterionAlias = ReturnType<typeof criterionAlias>;

/**
 * 交換倍率の行が、指定した方向の行であるという条件を作る。
 */
function isPairOf(pair: ExchangeRatePair): SQL | undefined {
  return and(
    eq(exchangeRate.sourceEvaluationCriterionId, pair.sourceEvaluationCriterionId),
    eq(exchangeRate.targetEvaluationCriterionId, pair.targetEvaluationCriterionId),
  );
}

/**
 * 現在の`version`が`expectedVersion`なら次の`version`、違えばNULLになる式。
 * `expectedVersion`が`null`なら、いつもNULLになる。
 */
function nextVersionIf(expectedVersion: number | null): SQL {
  return sql`CASE WHEN ${exchangeRate.version} = ${expectedVersion} THEN ${(expectedVersion ?? 0) + 1} END`;
}
