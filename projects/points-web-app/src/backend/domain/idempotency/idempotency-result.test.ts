import { describe, expect, it } from "vite-plus/test";

import {
  createIdempotencyResult,
  IDEMPOTENCY_RESULT_TTL_MS,
  type IdempotencyScope,
  progressIdempotencyResult,
} from "./idempotency-result";

const COMMITTED_AT = Date.UTC(2026, 8, 1, 9, 0, 0, 125);

const SCOPE: IdempotencyScope = {
  owner: { userId: "user-1" },
  operation: "DIRECT_EVALUATION_COMMIT",
  idempotencyKey: "key-1",
};

/**
 * 再送に返す結果の、IDと有効期限の決まりを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#通信idと二重処理防止
 */
describe("冪等性の結果", () => {
  it("`idem_`付きのIDを持ち、確定日時を作成日時にする", () => {
    const result = createResult({ followUpPending: false, inputPending: false });

    expect(result.id).toMatch(/^idem_/);
    expect(result.createdAt).toBe(COMMITTED_AT);
    expect(createResult({ followUpPending: false, inputPending: false }).id).not.toBe(result.id);
  });

  it.each([
    { followUpPending: false, inputPending: false, expiresAt: COMMITTED_AT + 86_400_000 },
    { followUpPending: true, inputPending: false, expiresAt: null },
    { followUpPending: false, inputPending: true, expiresAt: null },
    { followUpPending: true, inputPending: true, expiresAt: null },
  ])(
    "続きの残り$followUpPending・本文の残り$inputPendingの結果の期限は$expiresAtにする",
    ({ followUpPending, inputPending, expiresAt }) => {
      const result = createResult({ followUpPending, inputPending });

      expect(result).toMatchObject({ followUpPending, inputPending, expiresAt });
    },
  );

  it("次の単位を確定した結果は、IDと作成日時を保ち、残りがなくなった単位の確定から24時間を期限にする", () => {
    const started = createResult({ followUpPending: false, inputPending: true });
    const progressedAt = COMMITTED_AT + 60_000;

    const progressed = progressIdempotencyResult(started, {
      data: { count: 2 },
      committedAt: progressedAt,
      followUpPending: false,
      inputPending: false,
    });

    expect(progressed).toEqual({
      ...started,
      data: { count: 2 },
      inputPending: false,
      expiresAt: progressedAt + IDEMPOTENCY_RESULT_TTL_MS,
    });
  });

  it("次の単位を確定しても続きか本文の残りがあれば、期限を持たない", () => {
    const started = createResult({ followUpPending: false, inputPending: true });

    const progressed = progressIdempotencyResult(started, {
      data: { count: 2 },
      committedAt: COMMITTED_AT + 60_000,
      followUpPending: true,
      inputPending: false,
    });

    expect(progressed).toMatchObject({
      followUpPending: true,
      inputPending: false,
      expiresAt: null,
    });
  });
});

// --------------------------------------------------

/**
 * 続きと本文の残りを指定して、確定した結果を作る。
 */
function createResult(pending: { followUpPending: boolean; inputPending: boolean }) {
  return createIdempotencyResult({
    scope: SCOPE,
    requestHash: "0".repeat(64),
    status: 201,
    resultId: null,
    data: { count: 1 },
    committedAt: COMMITTED_AT,
    ...pending,
  });
}
