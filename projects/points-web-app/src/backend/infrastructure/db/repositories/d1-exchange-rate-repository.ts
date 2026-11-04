import { and, desc, eq, exists, or, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { alias } from "drizzle-orm/sqlite-core";

import type {
  ExchangeRate,
  ExchangeRateChange,
  ExchangeRatePair,
} from "../../../domain/exchange-rates/exchange-rate";
import { APP_ADMIN_ROLE } from "../../../domain/users/app-admin";
import type {
  ExchangeRateCriterion,
  ExchangeRateListing,
  ExchangeRateRepository,
} from "../../../usecases/ports/exchange-rate-repository";
import { member, user } from "../schema/auth";
import { evaluationCriterion } from "../schema/evaluation-criterion";
import { exchangeRate } from "../schema/exchange-rate";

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
    const pairList = JSON.stringify(
      pairs.map((pair) => [pair.sourceEvaluationCriterionId, pair.targetEvaluationCriterionId]),
    );
    return this.db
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

  async listByCriterion(
    evaluationCriterionId: string,
    viewerId: string | null,
    { offset, limit }: { offset: number; limit: number },
  ): Promise<ExchangeRateListing[]> {
    const source = criterionAlias("source");
    const target = criterionAlias("target");
    const sourceColumns = this.criterionColumns(source, viewerId);
    const targetColumns = this.criterionColumns(target, viewerId);
    const isOutgoing = eq(exchangeRate.sourceEvaluationCriterionId, evaluationCriterionId);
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
          or(isOutgoing, eq(exchangeRate.targetEvaluationCriterionId, evaluationCriterionId)),
          or(source.isPublic, sourceColumns.manageable),
          or(target.isPublic, targetColumns.manageable),
        ),
      )
      .orderBy(counterpart("name"), counterpart("id"), desc(isOutgoing))
      .limit(limit)
      .offset(offset);
  }

  async apply(changes: readonly ExchangeRateChange[], now: number): Promise<boolean> {
    const [first, ...rest] = changes.flatMap((change) =>
      change.operation === "SAVE" ? [this.saveQuery(change, now)] : this.deleteQueries(change),
    );
    try {
      await this.db.batch([first!, ...rest]);
      return true;
    } catch (error) {
      if (isVersionGuardViolation(error)) return false;
      throw error;
    }
  }

  /**
   * 評価軸の表示の列と、閲覧者がその軸を管理できるか（管理者か`appAdmin`か）の式。
   * 未ログインの閲覧者は、どの軸も管理できない。
   */
  private criterionColumns(criterion: CriterionAlias, viewerId: string | null) {
    const manageable =
      viewerId === null
        ? sql<boolean>`0`
        : sql<boolean>`(${or(
            exists(
              this.db
                .select({ id: user.id })
                .from(user)
                .where(and(eq(user.id, viewerId), eq(user.role, APP_ADMIN_ROLE))),
            ),
            exists(
              this.db
                .select({ id: member.id })
                .from(member)
                .where(
                  and(
                    eq(member.organizationId, criterion.organizationId),
                    eq(member.userId, viewerId),
                  ),
                ),
            ),
          )})`;
    return {
      id: criterion.id,
      name: criterion.name,
      isPublic: criterion.isPublic,
      exchangeEnabled: criterion.exchangeEnabled,
      manageable: manageable.mapWith(Boolean),
    };
  }

  /**
   * 1つの方向の作成・更新の文。
   * 行がある場合は、確定の時点の`version`が`expectedVersion`と違えば`version`をNULLにし、NOT NULLの違反でbatch全体を取り消す。
   * 新規作成で行が既にある場合も、同じ違反になる。
   * 検証の後にほかの要求が消した行の更新は、保存する値と次の`version`で作り直す。
   */
  private saveQuery(
    change: Extract<ExchangeRateChange, { operation: "SAVE" }>,
    now: number,
  ): BatchItem<"sqlite"> {
    const { multiplier, status, expectedVersion } = change;
    return this.db
      .insert(exchangeRate)
      .values({
        sourceEvaluationCriterionId: change.sourceEvaluationCriterionId,
        targetEvaluationCriterionId: change.targetEvaluationCriterionId,
        multiplier,
        status,
        version: (expectedVersion ?? 0) + 1,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          exchangeRate.sourceEvaluationCriterionId,
          exchangeRate.targetEvaluationCriterionId,
        ],
        set: { multiplier, status, version: nextVersionIf(expectedVersion), updatedAt: now },
      });
  }

  /**
   * 1つの方向の完全削除の文。
   * 削除の前に、確定の時点の`version`が`expectedVersion`と違えばNOT NULLの違反でbatch全体を取り消す。
   * 検証の後にほかの要求が消した行は、そのまま消えた状態とする。
   */
  private deleteQueries(
    change: Extract<ExchangeRateChange, { operation: "DELETE" }>,
  ): BatchItem<"sqlite">[] {
    const isPair = and(
      eq(exchangeRate.sourceEvaluationCriterionId, change.sourceEvaluationCriterionId),
      eq(exchangeRate.targetEvaluationCriterionId, change.targetEvaluationCriterionId),
    );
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
 * 評価軸の表の別名を作る。
 * 一覧では交換元・交換先の2つを結合するため、列の式を共通にできるよう評価軸の表はいつも別名で使う。
 */
function criterionAlias(name: string) {
  return alias(evaluationCriterion, name);
}

type CriterionAlias = ReturnType<typeof criterionAlias>;

/**
 * 現在の`version`が`expectedVersion`なら次の`version`、違えばNULLになる式。
 * `expectedVersion`が`null`なら、いつもNULLになる。
 */
function nextVersionIf(expectedVersion: number | null): SQL {
  return sql`CASE WHEN ${exchangeRate.version} = ${expectedVersion} THEN ${(expectedVersion ?? 0) + 1} END`;
}

/**
 * `version`をNULLにしたNOT NULLの違反による失敗かを判定する。
 * Drizzleは、D1の例外を`cause`に持つ例外で包む。
 */
function isVersionGuardViolation(error: unknown): boolean {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  return (
    cause instanceof Error &&
    cause.message.includes("NOT NULL constraint failed: exchange_rate.version")
  );
}
