import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import {
  completionOf,
  type IdempotencyOwner,
  type IdempotencyResult,
  type IdempotencyScope,
} from "../../../domain/idempotency/idempotency-result";
import type { IdempotencyResultRepository } from "../../../usecases/ports/idempotency-result-repository";
import { idempotencyResult } from "../schema/idempotency-result";

/**
 * D1の`idempotency_result`を保存先とする、再送に返す確定結果の保存先。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
export class D1IdempotencyResultRepository implements IdempotencyResultRepository {
  constructor(private readonly db: DrizzleD1Database) {}

  async findActive<TData>(
    scope: IdempotencyScope,
    now: number,
  ): Promise<IdempotencyResult<TData> | null> {
    const row = await this.db
      .select()
      .from(idempotencyResult)
      .where(
        and(
          scopeCondition(scope),
          or(isNull(idempotencyResult.expiresAt), gt(idempotencyResult.expiresAt, now)),
        ),
      )
      .get();
    if (row === undefined) return null;
    return {
      id: row.id,
      scope,
      requestHash: row.requestHash,
      status: row.resultStatus,
      resultId: row.resultId,
      data: row.resultBody as TData,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      followUpPending: row.followUpPending,
      inputPending: row.inputPending,
    };
  }

  async deleteExpired(now: number, limit: number): Promise<void> {
    const expiredIds = this.db
      .select({ id: idempotencyResult.id })
      .from(idempotencyResult)
      .where(lte(idempotencyResult.expiresAt, now))
      .orderBy(asc(idempotencyResult.expiresAt))
      .limit(limit);
    await this.db.delete(idempotencyResult).where(inArray(idempotencyResult.id, expiredIds));
  }
}

/**
 * 確定した結果を、業務変更と同じ`db.batch()`で保存する問い合わせを返す。
 * 同じ識別範囲に期限切れの結果が残っていれば、その行を消してから新しい結果を入れる。
 * 有効な結果が残っていれば一意索引の違反でbatch全体が取り消されるため、業務変更も反映しない。
 * 同じbatchの別の行は、`result.id`で結果を参照する。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 */
export function saveIdempotencyResultQueries(db: DrizzleD1Database, result: IdempotencyResult) {
  return [
    db
      .delete(idempotencyResult)
      .where(and(scopeCondition(result.scope), lte(idempotencyResult.expiresAt, result.createdAt))),
    db.insert(idempotencyResult).values({
      id: result.id,
      ...ownerColumns(result.scope.owner),
      operation: result.scope.operation,
      idempotencyKey: result.scope.idempotencyKey,
      requestHash: result.requestHash,
      resultStatus: result.status,
      resultId: result.resultId,
      resultBody: result.data,
      createdAt: result.createdAt,
      expiresAt: result.expiresAt,
      followUpPending: result.followUpPending,
      inputPending: result.inputPending,
    }),
  ] as const;
}

/**
 * 保存済みの結果の`data`を書き換える1か所。
 * `path`はSQLiteのJSONパス（配列の末尾への追加は`$.items[#]`）とし、`value`はJSONにして入れる。
 */
export interface IdempotencyResultBodyChange {
  path: string;
  value: unknown;
}

/**
 * 複数の単位で確定する操作の、次の単位の確定と同じ`db.batch()`で、保存済みの結果を進める問い合わせを返す。
 * `result`は`progressIdempotencyResult()`で進めた結果とし、残りの有無と有効期限をその値にする。
 * `data`は全体を書き直さず、`bodyChanges`を順に当て、`completion`があれば残りの有無に合わせる。
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ../../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../usecases/distribution/continue-follow-ups.worker.test.ts
 */
export function progressIdempotencyResultQueries(
  db: DrizzleD1Database,
  {
    result,
    bodyChanges,
  }: { result: IdempotencyResult; bodyChanges: readonly IdempotencyResultBodyChange[] },
) {
  const changes = bodyChanges.map(
    ({ path, value }) => sql`, ${path}, json(${JSON.stringify(value)})`,
  );
  return [
    db
      .update(idempotencyResult)
      .set({
        resultBody: sql`json_replace(json_set(${idempotencyResult.resultBody}${sql.join(changes)}), '$.completion', ${completionOf(result)})`,
        expiresAt: result.expiresAt,
        followUpPending: result.followUpPending,
        inputPending: result.inputPending,
      })
      .where(eq(idempotencyResult.id, result.id)),
  ] as const;
}

// --------------------------------------------------

/**
 * 識別範囲に一致する行の条件。
 */
function scopeCondition(scope: IdempotencyScope) {
  const owner = ownerColumns(scope.owner);
  return and(
    owner.userId === null
      ? eq(idempotencyResult.clientId, owner.clientId)
      : eq(idempotencyResult.userId, owner.userId),
    eq(idempotencyResult.operation, scope.operation),
    eq(idempotencyResult.idempotencyKey, scope.idempotencyKey),
  );
}

/**
 * 識別範囲の持ち主を、`user_id`と`client_id`の列の値にする。
 */
function ownerColumns(
  owner: IdempotencyOwner,
): { userId: string; clientId: null } | { userId: null; clientId: string } {
  return "userId" in owner
    ? { userId: owner.userId, clientId: null }
    : { userId: null, clientId: owner.clientId };
}
