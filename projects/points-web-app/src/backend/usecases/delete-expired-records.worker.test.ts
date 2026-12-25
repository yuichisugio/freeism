import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { D1AuthVerificationRepository } from "../infrastructure/db/repositories/d1-auth-verification-repository";
import { D1IdempotencyResultRepository } from "../infrastructure/db/repositories/d1-idempotency-result-repository";
import { insertUser } from "../test/support/user-rows";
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
    env.DB.prepare("DELETE FROM oauth_client_assertion"),
    env.DB.prepare("DELETE FROM session"),
  ]);
});

/**
 * 使い切った予算。
 */
const EXHAUSTED_BUDGET = { remainingCalls: () => 0 };

/**
 * 十分に残る予算。
 */
const AMPLE_BUDGET = { remainingCalls: () => 40 };

/**
 * 日次Cronで、期限切れの冪等性の結果とBetter Authの検証情報・client assertion・セッションを、古い順に上限件数まで消すことを確かめる。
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
    await insertClientAssertions([
      ["expired-assertion", NOW - 1],
      ["active-assertion", NOW + 1],
    ]);
    await insertSessions([
      ["expired-session", NOW - 1],
      ["active-session", NOW + 1],
    ]);

    await worker.scheduled(createScheduledController({ scheduledTime: NOW }), env);

    expect(await remainingIds("idempotency_result")).toEqual(["active", "incomplete"]);
    expect(await remainingIds("verification")).toEqual(["active-state"]);
    expect(await remainingIds("oauth_client_assertion")).toEqual(["active-assertion"]);
    expect(await remainingIds("session")).toEqual(["active-session"]);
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
    await insertClientAssertions([
      ["newest-assertion", NOW - 1],
      ["oldest-assertion", NOW - 3],
      ["middle-assertion", NOW - 2],
    ]);
    await insertSessions([
      ["newest-session", NOW - 1],
      ["oldest-session", NOW - 3],
      ["middle-session", NOW - 2],
    ]);
    const options = { now: NOW, limit: 2, budget: EXHAUSTED_BUDGET };

    await deleteExpiredRecords(createRepositories(), options);

    expect(await remainingIds("idempotency_result")).toEqual(["newest"]);
    expect(await remainingIds("verification")).toEqual(["newest-state"]);
    expect(await remainingIds("oauth_client_assertion")).toEqual(["newest-assertion"]);
    expect(await remainingIds("session")).toEqual(["newest-session"]);

    await deleteExpiredRecords(createRepositories(), options);

    expect(await remainingIds("idempotency_result")).toEqual([]);
    expect(await remainingIds("verification")).toEqual([]);
    expect(await remainingIds("oauth_client_assertion")).toEqual([]);
    expect(await remainingIds("session")).toEqual([]);
  });

  it("予算が残る間は、検証情報・client assertion・セッションの期限切れの行を上限件数ずつ繰り返し消す", async () => {
    await insertIdempotencyResults([
      ["first", NOW - 3],
      ["second", NOW - 2],
      ["third", NOW - 1],
    ]);
    await insertVerifications(
      Array.from({ length: 5 }, (_, index) => [`expired-state-${index}`, NOW - 1] as const),
    );
    await insertClientAssertions(
      Array.from({ length: 5 }, (_, index) => [`expired-assertion-${index}`, NOW - 1] as const),
    );
    await insertSessions(
      Array.from({ length: 5 }, (_, index) => [`expired-session-${index}`, NOW - 1] as const),
    );

    await deleteExpiredRecords(createRepositories(), {
      now: NOW,
      limit: 2,
      budget: AMPLE_BUDGET,
    });

    expect(await remainingIds("idempotency_result")).toEqual(["third"]);
    expect(await remainingIds("verification")).toEqual([]);
    expect(await remainingIds("oauth_client_assertion")).toEqual([]);
    expect(await remainingIds("session")).toEqual([]);
  });
});

/**
 * D1を保存先とする削除の保存先を作る。
 */
function createRepositories() {
  const db = drizzle(env.DB);
  return {
    idempotencyResults: new D1IdempotencyResultRepository(db),
    authVerifications: new D1AuthVerificationRepository(db),
  };
}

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
async function insertVerifications(rows: (readonly [id: string, expiresAt: number])[]) {
  await env.DB.batch(
    rows.map(([id, expiresAt]) =>
      env.DB.prepare(
        "INSERT INTO verification (id, identifier, value, expires_at) VALUES (?, ?, '{}', ?)",
      ).bind(id, id, expiresAt),
    ),
  );
}

/**
 * 指定したIDと有効期限の、OAuthのclient assertionの再送防止の記録を保存する。
 */
async function insertClientAssertions(rows: (readonly [id: string, expiresAt: number])[]) {
  await env.DB.batch(
    rows.map(([id, expiresAt]) =>
      env.DB.prepare("INSERT INTO oauth_client_assertion (id, expires_at) VALUES (?, ?)").bind(
        id,
        expiresAt,
      ),
    ),
  );
}

/**
 * 1人の利用者の、指定したIDと有効期限のセッションを保存する。
 */
async function insertSessions(rows: (readonly [id: string, expiresAt: number])[]) {
  const userId = await insertUser();
  await env.DB.batch(
    rows.map(([id, expiresAt]) =>
      env.DB.prepare(
        "INSERT INTO session (id, expires_at, token, updated_at, user_id) VALUES (?, ?, ?, ?, ?)",
      ).bind(id, expiresAt, id, NOW - 86_400_000, userId),
    ),
  );
}

/**
 * 残っている行のIDを、IDの順に返す。
 */
async function remainingIds(
  table: "idempotency_result" | "verification" | "oauth_client_assertion" | "session",
): Promise<string[]> {
  const { results } = await env.DB.prepare(`SELECT id FROM ${table} ORDER BY id`).all<{
    id: string;
  }>();
  return results.map((row) => row.id);
}
