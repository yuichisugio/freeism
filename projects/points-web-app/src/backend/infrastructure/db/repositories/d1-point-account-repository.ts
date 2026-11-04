import { and, asc, eq, type SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { PointAccountSummary } from "../../../domain/points/point-account";
import type { PointAccountRepository } from "../../../usecases/ports/point-account-repository";
import { evaluationCriterion, evaluationCriterionVersion } from "../schema/evaluation-criterion";
import { pointAccount, pointAmountVisibility } from "../schema/point-ledger";
import { latestVersion } from "./d1-evaluation-criterion-repository";

/**
 * D1の`point_account`を保存先とする、口座の読み出し。
 * 評価軸と最新の計算条件のバージョンを結合し、金額の公開範囲を外部結合する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../http/routes/point-account-routes.worker.test.ts
 */
export class D1PointAccountRepository implements PointAccountRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  listByUser(userId: string): Promise<PointAccountSummary[]> {
    return this.selectAccounts(eq(pointAccount.userId, userId));
  }

  async find(userId: string, evaluationCriterionId: string): Promise<PointAccountSummary | null> {
    const [account] = await this.selectAccounts(
      and(
        eq(pointAccount.userId, userId),
        eq(pointAccount.evaluationCriterionId, evaluationCriterionId),
      )!,
    );
    return account ?? null;
  }

  // --------------------------------------------------

  /**
   * 条件に合う口座を、評価軸ID昇順に読む。
   * 公開範囲の行がない口座は、残高・累計評価額とも非公開とする。
   */
  private async selectAccounts(condition: SQL): Promise<PointAccountSummary[]> {
    const rows = await this.db
      .select({
        evaluationCriterionId: pointAccount.evaluationCriterionId,
        name: evaluationCriterion.name,
        status: evaluationCriterion.status,
        isCriterionPublic: evaluationCriterion.isPublic,
        minimumUnit: evaluationCriterionVersion.minimumUnit,
        balance: pointAccount.balance,
        evaluationTotal: pointAccount.evaluationTotal,
        isBalancePublic: pointAmountVisibility.isBalancePublic,
        isEvaluationTotalPublic: pointAmountVisibility.isEvaluationTotalPublic,
      })
      .from(pointAccount)
      .innerJoin(
        evaluationCriterion,
        eq(evaluationCriterion.id, pointAccount.evaluationCriterionId),
      )
      .innerJoin(
        evaluationCriterionVersion,
        and(
          eq(evaluationCriterionVersion.evaluationCriterionId, evaluationCriterion.id),
          eq(evaluationCriterionVersion.effectiveAt, latestVersion),
        ),
      )
      .leftJoin(
        pointAmountVisibility,
        and(
          eq(pointAmountVisibility.userId, pointAccount.userId),
          eq(pointAmountVisibility.evaluationCriterionId, pointAccount.evaluationCriterionId),
        ),
      )
      .where(condition)
      .orderBy(asc(pointAccount.evaluationCriterionId));
    return rows.map((row) => ({
      ...row,
      isBalancePublic: row.isBalancePublic ?? false,
      isEvaluationTotalPublic: row.isEvaluationTotalPublic ?? false,
    }));
  }
}
