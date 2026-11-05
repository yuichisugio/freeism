import { and, asc, eq, isNull } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import type { CorrectionTriggerRepository } from "../../../usecases/ports/correction-trigger-repository";
import { correctionTrigger } from "../schema/correction-trigger";

/**
 * D1の`correction_trigger`を保存先とする、訂正の契機の進み具合の保存先。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ../../../http/routes/monthly-evaluation-setting-routes.worker.test.ts
 */
export class D1CorrectionTriggerRepository implements CorrectionTriggerRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async listOpenTriggerIds({
    idempotencyResultId,
    limit,
  }: {
    idempotencyResultId: string;
    limit: number;
  }): Promise<string[]> {
    // 索引`(idempotency_result_id)`で結果の契機を引く。
    const rows = await this.db
      .select({ id: correctionTrigger.id })
      .from(correctionTrigger)
      .where(
        and(
          eq(correctionTrigger.idempotencyResultId, idempotencyResultId),
          isNull(correctionTrigger.completedAt),
        ),
      )
      .orderBy(asc(correctionTrigger.referenceAt), asc(correctionTrigger.id))
      .limit(limit);
    return rows.map(({ id }) => id);
  }
}
