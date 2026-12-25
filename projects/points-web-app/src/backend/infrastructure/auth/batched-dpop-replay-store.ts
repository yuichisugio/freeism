import type { DpopReplayReservation, DpopReplayStore } from "better-auth/oauth2";
import { sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { verification } from "../db/schema/auth";

/**
 * 1つの要求で検証する複数のDPoP proofの再送の記録を、検証中は集めるだけにし、検証の後に1文でまとめて予約する保存先。
 * 落札者ごとの`storeFor(index)`を標準の`verifyAccessTokenRequest`へ渡し、全員の検証が通った後に`reserveCollected()`で予約する。
 * 予約はBetter Authの`createDpopReplayStore`と同じ識別子（`dpop-proof:`で始まる値）の`verification`の行とし、その識別子をIDとして一意にする。
 * D1の呼び出しは、proofの数によらず1回にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#落札精算の引き落とし
 * @see ../../http/routes/settlement-routes.worker.test.ts
 */
export class BatchedDpopReplayStore {
  readonly #reservations = new Map<number, DpopReplayReservation>();

  constructor(private readonly db: DrizzleD1Database) {}

  /**
   * `index`の位置のproofの検証に渡す保存先。
   * 再送の記録を集めるだけで、予約は`reserveCollected()`まで行わない。
   */
  storeFor(index: number): DpopReplayStore {
    return {
      reserve: (reservation) => {
        this.#reservations.set(index, reservation);
        return true;
      },
    };
  }

  /**
   * 集めた全proofの記録を1文で予約し、使用済みか、要求の中で同じproofが重なる位置を昇順で返す。
   * 同じ要求の中で重なるproofは、全部の位置を返す。
   */
  async reserveCollected(): Promise<number[]> {
    const proofsByKey = new Map<string, { expiresAt: number; indexes: number[] }>();
    for (const [index, { key, expiresAt }] of this.#reservations) {
      const proof = proofsByKey.get(key);
      if (proof === undefined) {
        proofsByKey.set(key, { expiresAt: expiresAt.getTime(), indexes: [index] });
      } else {
        proof.indexes.push(index);
      }
    }
    if (proofsByKey.size === 0) return [];
    const now = Date.now();
    const rows = [...proofsByKey].map(([key, { expiresAt }]) => ({
      id: identifierOf(key),
      value: key,
      expiresAt,
    }));
    // 挿入の後に`ON CONFLICT`を続けられるよう、構文の曖昧さを避ける`WHERE true`を付ける。
    const inserted = await this.db
      .insert(verification)
      .select(
        sql`SELECT value ->> 'id', value ->> 'id', value ->> 'value', value ->> 'expiresAt', ${now}, ${now}
          FROM json_each(${JSON.stringify(rows)}) WHERE true`,
      )
      .onConflictDoNothing({ target: verification.id })
      .returning({ id: verification.id });
    const reservedIds = new Set(inserted.map(({ id }) => id));
    return [...proofsByKey]
      .flatMap(([key, { indexes }]) =>
        reservedIds.has(identifierOf(key)) && indexes.length === 1 ? [] : indexes,
      )
      .sort((left, right) => left - right);
  }
}

// --------------------------------------------------

/**
 * 再送の記録のキーから、標準の`createDpopReplayStore`と同じ識別子を作る。
 */
function identifierOf(key: string): string {
  return `dpop-proof:${key}`;
}
