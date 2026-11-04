import { env } from "cloudflare:workers";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vite-plus/test";

import { hashCanonicalJson } from "../../../shared/utils/canonical-json-hash";
import {
  createIdempotencyResult,
  type IdempotencyScope,
} from "../../domain/idempotency/idempotency-result";
import {
  D1IdempotencyResultRepository,
  saveIdempotencyResultQueries,
} from "../../infrastructure/db/repositories/d1-idempotency-result-repository";
import { user } from "../../infrastructure/db/schema/auth";
import { findLoginOwnerId, googleLogin, signInWith } from "../../test/support/oauth-login";
import { probeWorker } from "../../test/support/probe-api";
import { createTestBrowser, type TestBrowser } from "../../test/support/test-browser";
import { UsecaseError } from "../usecase-error";
import { executeIdempotently } from "./execute-idempotently";

/**
 * 業務変更と同じbatchで保存した結果による、再送の照合・期限後の置き換え・同時要求の扱いを確かめる。
 * 確認用の経路は、本人の`user.description`へ本文の`text`を書き足す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#業務変更の一括確定
 */
describe("Idempotency-Keyによる二重処理の防止", () => {
  it("初回の確定で、業務変更と再送に返す結果を保存する", async () => {
    const { browser, userId } = await signInToProbe();

    const response = await postNote(browser, "first-key", "a");

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      data: { text: "a" },
      meta: { requestId: response.headers.get("x-request-id") },
    });
    expect(await descriptionOf(userId)).toBe("a");
    const stored = await storedResultsOf(userId);
    expect(stored).toEqual([
      expect.objectContaining({ idempotency_key: "first-key", result_status: 201 }),
    ]);
    expect(stored[0]?.expires_at).toBe(Number(stored[0]?.created_at) + 86_400_000);
  });

  it("同じ要求の再送には、業務処理を繰り返さずに保存した結果と今回の通信IDを返す", async () => {
    const { browser, userId } = await signInToProbe();
    const first = await postNote(browser, "retry-key", "a");

    const retried = await postNote(browser, "retry-key", "a");

    expect(retried.status).toBe(201);
    const requestId = retried.headers.get("x-request-id");
    expect(requestId).not.toBe(first.headers.get("x-request-id"));
    expect(await retried.json()).toEqual({ data: { text: "a" }, meta: { requestId } });
    expect(await descriptionOf(userId)).toBe("a");
  });

  it("同じキーで内容が違う要求は、409 IDEMPOTENCY_KEY_REUSED で拒否する", async () => {
    const { browser, userId } = await signInToProbe();
    await postNote(browser, "reused-key", "a");

    const response = await postNote(browser, "reused-key", "b");

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    expect(await descriptionOf(userId)).toBe("a");
  });

  it("期限切れの結果が残る同じキーの要求は、新しい操作として実行し、結果を置き換える", async () => {
    const { browser, userId } = await signInToProbe();
    await postNote(browser, "expired-key", "a");
    await env.DB.prepare(
      "UPDATE idempotency_result SET created_at = ?, expires_at = ? WHERE user_id = ?",
    )
      .bind(Date.now() - 86_400_001, Date.now() - 1, userId)
      .run();

    const response = await postNote(browser, "expired-key", "b");

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ data: { text: "b" } });
    expect(await descriptionOf(userId)).toBe("ab");
    const stored = await storedResultsOf(userId);
    expect(stored).toHaveLength(1);
    expect(Number(stored[0]?.expires_at)).toBeGreaterThan(Date.now());
  });

  it("未完了の結果は、確定から24時間を過ぎても再送の照合に使う", async () => {
    const { browser, userId } = await signInToProbe();
    await postNote(browser, "incomplete-key", "a");
    await env.DB.prepare(
      "UPDATE idempotency_result SET created_at = ?, expires_at = NULL WHERE user_id = ?",
    )
      .bind(Date.now() - 2 * 86_400_000, userId)
      .run();

    const retried = await postNote(browser, "incomplete-key", "a");
    const reused = await postNote(browser, "incomplete-key", "b");

    expect(retried.status).toBe(201);
    expect(reused.status).toBe(409);
    expect(await descriptionOf(userId)).toBe("a");
  });
});

describe("同じキーの要求が同時に届いた場合", () => {
  it("先に確定した同じ内容の結果を返し、自身の業務変更は全件取り消す", async () => {
    const { userId } = await signInToProbe();
    const request = await requestOf(userId, "concurrent-key", { text: "a" });

    const result = await executeIdempotently(repository(), request, () =>
      commitAfterCompetitor(userId, request, request.requestHash),
    );

    expect(result.data).toEqual({ text: "competitor" });
    expect(await descriptionOf(userId)).toBe("");
  });

  it("先に確定した結果と内容が違えば、IDEMPOTENCY_KEY_REUSED とする", async () => {
    const { userId } = await signInToProbe();
    const request = await requestOf(userId, "concurrent-key", { text: "a" });
    const competitorHash = await hashCanonicalJson({ text: "b" });

    const execution = executeIdempotently(repository(), request, () =>
      commitAfterCompetitor(userId, request, competitorHash),
    );

    await expect(execution).rejects.toBeInstanceOf(UsecaseError);
    await expect(execution).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
    expect(await descriptionOf(userId)).toBe("");
  });
});

// --------------------------------------------------

/**
 * 確認用の経路を持つPoints APIへ、新しいGoogleアカウントの本人としてログインする。
 */
async function signInToProbe(): Promise<{ browser: TestBrowser; userId: string }> {
  const browser = createTestBrowser(probeWorker);
  const login = googleLogin();
  await signInWith(browser, login);
  return { browser, userId: await findLoginOwnerId(login) };
}

/**
 * 確認用の更新を、指定したIdempotency-Keyで送る。
 */
function postNote(browser: TestBrowser, idempotencyKey: string, text: string): Promise<Response> {
  return browser.fetch("/api/v1/probe/notes", {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    body: JSON.stringify({ text, recipient: { amount: "1" } }),
  });
}

/**
 * 本人の`user.description`を返す。
 */
async function descriptionOf(userId: string): Promise<string | null> {
  return env.DB.prepare("SELECT description FROM user WHERE id = ?")
    .bind(userId)
    .first<string>("description");
}

/**
 * 本人の操作として保存した結果を返す。
 */
async function storedResultsOf(userId: string): Promise<Record<string, unknown>[]> {
  const { results } = await env.DB.prepare("SELECT * FROM idempotency_result WHERE user_id = ?")
    .bind(userId)
    .all();
  return results;
}

/**
 * D1を保存先とする結果の保存先を作る。
 */
function repository(): D1IdempotencyResultRepository {
  return new D1IdempotencyResultRepository(drizzle(env.DB));
}

/**
 * 本人の譲渡の確定として、要求の識別範囲と内容のハッシュを作る。
 */
async function requestOf(
  userId: string,
  idempotencyKey: string,
  input: unknown,
): Promise<{ scope: IdempotencyScope; requestHash: string; now: number }> {
  return {
    scope: { owner: { userId }, operation: "TRANSFER_COMMIT", idempotencyKey },
    requestHash: await hashCanonicalJson(input),
    now: Date.now(),
  };
}

/**
 * 自身の確定の直前に、同じキーの別の要求が結果を確定した状態を作ってから、業務変更と結果を同じbatchで保存する。
 */
async function commitAfterCompetitor(
  userId: string,
  request: { scope: IdempotencyScope; requestHash: string; now: number },
  competitorHash: string,
) {
  const db = drizzle(env.DB);
  const resultOf = (requestHash: string, text: string) =>
    createIdempotencyResult({
      scope: request.scope,
      requestHash,
      status: 201,
      resultId: null,
      data: { text },
      committedAt: request.now,
      completed: true,
      followUpPending: false,
    });
  await db.batch(saveIdempotencyResultQueries(db, resultOf(competitorHash, "competitor")));

  const own = resultOf(request.requestHash, "a");
  await db.batch([
    ...saveIdempotencyResultQueries(db, own),
    db
      .update(user)
      .set({ description: sql`${user.description} || 'a'` })
      .where(eq(user.id, userId)),
  ]);
  return own;
}
