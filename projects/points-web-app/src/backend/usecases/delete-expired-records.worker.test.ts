import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { D1AuthVerificationRepository } from "../infrastructure/db/repositories/d1-auth-verification-repository";
import { D1IdempotencyResultRepository } from "../infrastructure/db/repositories/d1-idempotency-result-repository";
import worker from "../test/support/worker-entry";
import { deleteExpiredRecords } from "./delete-expired-records";

/**
 * 日次Cronの実行時刻。
 */
const NOW = Date.UTC(2026, 10, 4);

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM idempotency_result"),
    env.DB.prepare("DELETE FROM verification"),
  ]);
});

/**
 * 日次Cronで、期限切れの冪等性の結果とBetter Authの検証情報を、古い順に上限件数まで消すことを確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
describe("日次Cronの期限切れの削除", () => {
  it("期限切れの行だけを消し、有効な行と未完了の結果を残す", async () => {
    await insertIdempotencyResults([
      ["expired", NOW - 1],
      ["expires-now", NOW],
      ["active", NOW + 1],
      ["incomplete", null],
    ]);
    await insertVerifications([
      ["expired-state", NOW - 1],
      ["active-state", NOW + 1],
    ]);

    await worker.scheduled(createScheduledController({ scheduledTime: NOW }), env);

    expect(await remainingIds("idempotency_result")).toEqual(["active", "incomplete"]);
    expect(await remainingIds("verification")).toEqual(["active-state"]);
  });

  it("期限切れの行を有効期限の古い順に上限件数まで消し、残りを次回へ持ち越す", async () => {
    await insertIdempotencyResults([
      ["newest", NOW - 1],
      ["oldest", NOW - 3],
      ["middle", NOW - 2],
    ]);
    await insertVerifications([
      ["newest-state", NOW - 1],
      ["oldest-state", NOW - 3],
      ["middle-state", NOW - 2],
    ]);
    const db = drizzle(env.DB);
    const repositories = {
      idempotencyResults: new D1IdempotencyResultRepository(db),
      authVerifications: new D1AuthVerificationRepository(db),
    };

    await deleteExpiredRecords(repositories, { now: NOW, limit: 2 });

    expect(await remainingIds("idempotency_result")).toEqual(["newest"]);
    expect(await remainingIds("verification")).toEqual(["newest-state"]);

    await deleteExpiredRecords(repositories, { now: NOW, limit: 2 });

    expect(await remainingIds("idempotency_result")).toEqual([]);
    expect(await remainingIds("verification")).toEqual([]);
  });
});

// --------------------------------------------------

/**
 * 精算の結果として、指定したIDと有効期限の行を保存する。
 * 有効期限が`null`の行は、続きが残る未完了の結果とする。
 */
async function insertIdempotencyResults(rows: [id: string, expiresAt: number | null][]) {
  await env.DB.batch(
    rows.map(([id, expiresAt]) =>
      env.DB.prepare(
        `INSERT INTO idempotency_result
          (id, client_id, operation, idempotency_key, request_hash, result_status, result_body, created_at, expires_at, follow_up_pending)
          VALUES (?, 'client-1', 'SETTLEMENT_DEBIT', ?, ?, 201, '{}', ?, ?, ?)`,
      ).bind(id, id, "0".repeat(64), NOW - 86_400_000, expiresAt, expiresAt === null ? 1 : 0),
    ),
  );
}

/**
 * 指定したIDと有効期限の検証情報を保存する。
 */
async function insertVerifications(rows: [id: string, expiresAt: number][]) {
  await env.DB.batch(
    rows.map(([id, expiresAt]) =>
      env.DB.prepare(
        "INSERT INTO verification (id, identifier, value, expires_at) VALUES (?, ?, '{}', ?)",
      ).bind(id, id, expiresAt),
    ),
  );
}

/**
 * 残っている行のIDを、IDの順に返す。
 */
async function remainingIds(table: "idempotency_result" | "verification"): Promise<string[]> {
  const { results } = await env.DB.prepare(`SELECT id FROM ${table} ORDER BY id`).all<{
    id: string;
  }>();
  return results.map((row) => row.id);
}
