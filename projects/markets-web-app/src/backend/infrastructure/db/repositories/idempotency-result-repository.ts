import { and, eq, gt, lte, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import {
  IDEMPOTENCY_RETENTION_MS,
  type IdempotencyRecord,
  type IdempotencyResultRepository,
  type IdempotencyScope,
  type IdempotentOutcome,
} from "../../../usecases/ports/idempotency-result-repository.ts";
import { user } from "../schema/auth.ts";
import { idempotencyResult } from "../schema/idempotency-result.ts";

/** D1の`idempotency_result`から、操作の結果を読む。 */
export class D1IdempotencyResultRepository implements IdempotencyResultRepository {
  readonly #db: DrizzleD1Database;

  constructor(db: DrizzleD1Database) {
    this.#db = db;
  }

  async findValid(scope: IdempotencyScope, now: Date) {
    const row = await this.#db
      .select()
      .from(idempotencyResult)
      .where(and(isSameScope(scope), gt(idempotencyResult.createdAt, expirationThreshold(now))))
      .get();
    return (
      row && {
        payloadHash: row.payloadHash,
        responseStatus: row.responseStatus as IdempotentOutcome["responseStatus"],
        data: JSON.parse(row.responseBody) as unknown,
      }
    );
  }
}

/**
 * 操作の結果を保存する文を作る。
 * 業務変更を保存するリポジトリが、同じ`batch()`の最後に並べる。
 * 期限切れの行だけを先に消すため、有効な結果があれば一意制約で`batch()`全体が取り消される。
 * 本人が先に退会していれば、`actorUserId`が`NULL`になり、同じく全体が取り消される。
 */
export function saveIdempotencyResult(db: DrizzleD1Database, record: IdempotencyRecord) {
  const { data, ...columns } = record;
  return [
    db
      .delete(idempotencyResult)
      .where(
        and(
          isSameScope(record),
          lte(idempotencyResult.createdAt, expirationThreshold(record.createdAt)),
        ),
      ),
    db.insert(idempotencyResult).values({
      ...columns,
      actorUserId: sql`(SELECT ${user.id} FROM ${user} WHERE ${user.id} = ${record.actorUserId} AND ${user.profileStatus} = 'ACTIVE')`,
      responseBody: JSON.stringify(data),
    }),
  ] as const;
}

// --------------------------------------------------

/** この日時以前に確定した結果は、`now`の時点で期限が切れている。 */
function expirationThreshold(now: Date): Date {
  return new Date(now.getTime() - IDEMPOTENCY_RETENTION_MS);
}

function isSameScope({ actorUserId, operation, idempotencyKey }: IdempotencyScope) {
  return and(
    eq(idempotencyResult.actorUserId, actorUserId),
    eq(idempotencyResult.operation, operation),
    eq(idempotencyResult.idempotencyKey, idempotencyKey),
  );
}
