import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import type { PayingWinner, RejectedUser } from "../../domain/settlement-plan.ts";
import type { PendingSettlement } from "../ports/auction-room-repository.ts";
import type { DebitResult } from "../ports/settlement-gateway.ts";
import {
  decideAfterDebit,
  decideAfterPreparation,
  decideSending,
  expireSettlement,
} from "./decide-settlement.ts";

/**
 * 精算の図の全分岐と、送信の前後で保存する内容を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#精算
 */

const CREATED_AT = new Date("2026-07-11T12:00:00.000Z");
const NOW = new Date("2026-07-11T12:10:00.000Z");
const SENT_AT = new Date("2026-07-11T12:05:00.000Z");
const RETRY_AT = new Date("2026-07-11T12:30:00.000Z");
/** `Retry-After`がないときの、次の試行時刻。 */
const NEXT_MINUTE = new Date("2026-07-11T12:11:00.000Z");

const closing: PendingSettlement = {
  id: "settlement",
  purchase: null,
  idempotencyKey: "key",
  sentAt: null,
  rejectedUsers: [],
  nextAttemptAt: CREATED_AT,
  createdAt: CREATED_AT,
};
const buyNow: PendingSettlement = {
  ...closing,
  purchase: { buyerUserId: "a", pointsConnectionId: "connection-a", quantity: 1 },
};
const unchanged = {
  status: "DEBITING",
  idempotencyKey: "key",
  sentAt: null,
  debitedAt: null,
  rejectedUsers: [],
};

function winner(userId: string): PayingWinner {
  return {
    userId,
    pointsConnectionId: `connection-${userId}`,
    quantity: 1,
    priceTickCount: new BigNumber(1),
    unitPrice: new BigNumber(1),
    components: [],
  };
}

/** 販売数量2の候補a・b・cから、除外した人を除いて順に2人を選ぶ。 */
function calculateClosing(rejectedUsers: readonly RejectedUser[], candidates = ["a", "b", "c"]) {
  return candidates
    .filter((candidate) => !rejectedUsers.some(({ userId }) => userId === candidate))
    .slice(0, 2)
    .map(winner);
}

const closingRound = {
  settlement: closing,
  calculatePlan: (rejectedUsers: readonly RejectedUser[]) => calculateClosing(rejectedUsers),
};
const buyNowRound = {
  settlement: buyNow,
  calculatePlan: (rejectedUsers: readonly RejectedUser[]) => calculateClosing(rejectedUsers, ["a"]),
};

/** 以前の送信の結果が分からない状態にする。 */
function withUnknownResult(round: typeof closingRound): typeof closingRound {
  return { ...round, settlement: { ...round.settlement, sentAt: SENT_AT } };
}

function decideDebit(round: typeof closingRound, result: DebitResult) {
  return decideAfterDebit(round, { result, sentAt: round.settlement.sentAt ?? NOW, now: NOW });
}

function rejected(...rejectedWinners: [index: number, reason: RejectedUser["reason"]][]) {
  return {
    outcome: "REJECTED" as const,
    rejectedWinners: rejectedWinners.map(([index, reason]) => ({ index, reason })),
  };
}

const finished = { nextAttemptAt: null, debitedAt: null };
const criterionUnavailable = { outcome: "CRITERION_UNAVAILABLE" as const, cause: null };
const procedureFailed = { outcome: "PROCEDURE_FAILED" as const, cause: null };

// --------------------------------------------------

describe("送る前の準備の結果", () => {
  it("1回で更新しきれなければ、要求を変えずにすぐ続ける", () => {
    expect(
      decideAfterPreparation(closingRound, {
        preparation: { outcome: "TOKENS_REMAINING" },
        now: NOW,
      }),
    ).toEqual({ ...unchanged, nextAttemptAt: NOW });
  });

  it("一時的な障害では、示された時刻か一定の間隔の後に続ける", () => {
    expect(
      decideAfterPreparation(closingRound, {
        preparation: { outcome: "UNAVAILABLE", retryAt: RETRY_AT },
        now: NOW,
      }),
    ).toEqual({ ...unchanged, nextAttemptAt: RETRY_AT });
    expect(
      decideAfterPreparation(closingRound, { preparation: { outcome: "UNAVAILABLE" }, now: NOW }),
    ).toEqual({ ...unchanged, nextAttemptAt: NEXT_MINUTE });
  });

  it("終了時の精算では、認可が無効な人だけを除き、新しいキーですぐに続ける", () => {
    const progress = decideAfterPreparation(closingRound, {
      preparation: { outcome: "UNAUTHORIZED", pointsConnectionIds: ["connection-b"] },
      now: NOW,
    });
    expect(progress).toMatchObject({
      status: "DEBITING",
      sentAt: null,
      rejectedUsers: [{ userId: "b", reason: "AUTHORIZATION_UNAVAILABLE" }],
      nextAttemptAt: NOW,
    });
    expect(progress.idempotencyKey).not.toBe("key");
  });

  it("認可が無効な人を除いても、ほかの人の更新が待つ時刻を示していれば、その時刻に続ける", () => {
    expect(
      decideAfterPreparation(closingRound, {
        preparation: {
          outcome: "UNAUTHORIZED",
          pointsConnectionIds: ["connection-b"],
          retryAt: RETRY_AT,
        },
        now: NOW,
      }),
    ).toMatchObject({ rejectedUsers: [{ userId: "b" }], nextAttemptAt: RETRY_AT });
  });

  it("全員を除いて落札者がいなくなれば、送らずに確定する", () => {
    expect(
      decideAfterPreparation(
        {
          settlement: closing,
          calculatePlan: (rejectedUsers) => calculateClosing(rejectedUsers, ["a", "b"]),
        },
        {
          preparation: {
            outcome: "UNAUTHORIZED",
            pointsConnectionIds: ["connection-a", "connection-b"],
          },
          now: NOW,
        },
      ),
    ).toMatchObject({ ...finished, status: "SETTLED" });
  });

  it("即時購入では、認可が無効なことを記録し、確保を戻す", () => {
    expect(
      decideAfterPreparation(buyNowRound, {
        preparation: { outcome: "UNAUTHORIZED", pointsConnectionIds: ["connection-a"] },
        now: NOW,
      }),
    ).toMatchObject({
      ...finished,
      status: "FAILED_RESTORED",
      rejectedUsers: [{ userId: "a", reason: "AUTHORIZATION_UNAVAILABLE" }],
    });
  });

  it("以前の送信が結果不明なら、認可が無効でも候補と確保を変えずに待つ", () => {
    for (const round of [closingRound, buyNowRound].map(withUnknownResult)) {
      expect(
        decideAfterPreparation(round, {
          preparation: { outcome: "UNAUTHORIZED", pointsConnectionIds: ["connection-a"] },
          now: NOW,
        }),
      ).toEqual({ ...unchanged, sentAt: SENT_AT, nextAttemptAt: NEXT_MINUTE });
    }
  });
});

// --------------------------------------------------

describe("送信の開始", () => {
  it("初めて送る前に送信の開始時刻を保存し、結果が残らなければ間隔の後に確かめる", () => {
    expect(decideSending(closing, NOW)).toEqual({
      canSend: true,
      progress: { ...unchanged, sentAt: NOW, nextAttemptAt: NEXT_MINUTE },
    });
  });

  it("再送では、期限の基準になる最初の送信の開始時刻を変えない", () => {
    expect(decideSending({ ...closing, sentAt: SENT_AT }, NOW)).toMatchObject({
      canSend: true,
      progress: { sentAt: SENT_AT },
    });
  });

  it("再送保証の期限の直前では、期限を過ぎて届くおそれがあるため送らずに期限を待つ", () => {
    const settlement = { ...closing, sentAt: SENT_AT };
    expect(decideSending(settlement, new Date("2026-07-12T12:00:00.000Z"))).toMatchObject({
      canSend: true,
    });
    expect(decideSending(settlement, new Date("2026-07-12T12:00:00.001Z"))).toEqual({
      canSend: false,
      progress: {
        ...unchanged,
        sentAt: SENT_AT,
        nextAttemptAt: new Date("2026-07-12T12:05:00.000Z"),
      },
    });
  });
});

// --------------------------------------------------

describe("送信の結果", () => {
  it("成功なら、以前の送信が結果不明でも、引き落としの日時を保存して確定する", () => {
    const debitedAt = new Date("2026-07-11T12:05:01.000Z");
    for (const round of [closingRound, buyNowRound, withUnknownResult(closingRound)]) {
      expect(decideDebit(round, { outcome: "DEBITED", debitedAt })).toMatchObject({
        status: "SETTLED",
        idempotencyKey: "key",
        debitedAt,
        nextAttemptAt: null,
      });
    }
  });

  it("残高不足の人だけを除き、新しいキーで計算し直す", () => {
    const progress = decideDebit(closingRound, rejected([1, "INSUFFICIENT_BALANCE"]));
    expect(progress).toMatchObject({
      status: "DEBITING",
      sentAt: null,
      rejectedUsers: [{ userId: "b", reason: "INSUFFICIENT_BALANCE" }],
      nextAttemptAt: NOW,
    });
    expect(progress.idempotencyKey).not.toBe("key");
  });

  it("除外は、これまでに除いた人の後ろへ追記し、除いた後の落札者の位置で特定する", () => {
    const rejectedUsers: RejectedUser[] = [{ userId: "a", reason: "AUTHORIZATION_UNAVAILABLE" }];
    expect(
      decideDebit(
        { ...closingRound, settlement: { ...closing, rejectedUsers } },
        rejected([0, "INSUFFICIENT_BALANCE"]),
      ),
    ).toMatchObject({
      status: "DEBITING",
      rejectedUsers: [...rejectedUsers, { userId: "b", reason: "INSUFFICIENT_BALANCE" }],
    });
  });

  it("即時購入の残高不足では、理由を記録して確保を戻す", () => {
    expect(decideDebit(buyNowRound, rejected([0, "INSUFFICIENT_BALANCE"]))).toMatchObject({
      ...finished,
      status: "FAILED_RESTORED",
      rejectedUsers: [{ userId: "a", reason: "INSUFFICIENT_BALANCE" }],
    });
  });

  it("認可の拒否では、誰も除かずに送信前へ戻し、同じキーですぐに続ける", () => {
    for (const round of [closingRound, buyNowRound]) {
      expect(decideDebit(round, rejected([0, "AUTHORIZATION_UNAVAILABLE"]))).toEqual({
        ...unchanged,
        nextAttemptAt: NOW,
      });
    }
  });

  it("認可の拒否と残高不足が混ざっていれば、残高不足の人だけを除く", () => {
    expect(
      decideDebit(
        closingRound,
        rejected([0, "AUTHORIZATION_UNAVAILABLE"], [1, "INSUFFICIENT_BALANCE"]),
      ),
    ).toMatchObject({
      sentAt: null,
      rejectedUsers: [{ userId: "b", reason: "INSUFFICIENT_BALANCE" }],
    });
  });

  it("以前の送信が結果不明なら、認可の拒否を含む結果では何も変えずに待つ", () => {
    for (const result of [
      rejected([0, "AUTHORIZATION_UNAVAILABLE"]),
      rejected([0, "AUTHORIZATION_UNAVAILABLE"], [1, "INSUFFICIENT_BALANCE"]),
    ]) {
      expect(decideDebit(withUnknownResult(closingRound), result)).toEqual({
        ...unchanged,
        sentAt: SENT_AT,
        nextAttemptAt: NEXT_MINUTE,
      });
    }
  });

  it("以前の送信が結果不明でも、残高不足だけの拒否なら反映されていないと分かるため除く", () => {
    expect(
      decideDebit(withUnknownResult(closingRound), rejected([0, "INSUFFICIENT_BALANCE"])),
    ).toMatchObject({ sentAt: null, rejectedUsers: [{ userId: "a" }] });
  });

  it("評価軸の停止・不存在では、終了時は失敗とし、即時購入は確保を戻す", () => {
    expect(decideDebit(closingRound, criterionUnavailable)).toMatchObject({
      ...finished,
      status: "SETTLEMENT_FAILED",
      rejectedUsers: [],
    });
    expect(decideDebit(buyNowRound, criterionUnavailable)).toMatchObject({
      ...finished,
      status: "FAILED_RESTORED",
      rejectedUsers: [],
    });
  });

  it("手順の失敗では、即時購入でも確保を戻さずに失敗とする", () => {
    for (const round of [closingRound, buyNowRound]) {
      expect(decideDebit(round, procedureFailed)).toMatchObject({
        ...finished,
        status: "SETTLEMENT_FAILED",
      });
    }
  });

  it("回数の制限では、以前の送信の結果が不明でなければ送信前へ戻す", () => {
    const limited: DebitResult = { outcome: "RATE_LIMITED", retryAt: RETRY_AT };
    expect(decideDebit(closingRound, limited)).toEqual({ ...unchanged, nextAttemptAt: RETRY_AT });
    expect(decideDebit(withUnknownResult(closingRound), limited)).toEqual({
      ...unchanged,
      sentAt: SENT_AT,
      nextAttemptAt: RETRY_AT,
    });
  });

  it("結果不明なら、送信の開始時刻を残し、同じ要求とキーで確かめる", () => {
    expect(decideDebit(closingRound, { outcome: "UNKNOWN" })).toEqual({
      ...unchanged,
      sentAt: NOW,
      nextAttemptAt: NEXT_MINUTE,
    });
  });
});

// --------------------------------------------------

describe("期限", () => {
  const nextDay = (at: Date, offsetMs: number) => new Date(at.getTime() + 86_400_000 + offsetMs);

  it("送信した後は最初の送信から、送信する前は精算の作成から1日で終える", () => {
    expect(expireSettlement(closing, nextDay(CREATED_AT, -1))).toBeNull();
    expect(expireSettlement(closing, nextDay(CREATED_AT, 0))).not.toBeNull();
    const sent = { ...closing, sentAt: SENT_AT };
    expect(expireSettlement(sent, nextDay(SENT_AT, -1))).toBeNull();
    expect(expireSettlement(sent, nextDay(SENT_AT, 0))).not.toBeNull();
  });

  it("送っていない即時購入だけは確保を戻し、それ以外は失敗とする", () => {
    const expire = (settlement: PendingSettlement) =>
      expireSettlement(settlement, nextDay(SENT_AT, 0));
    expect(expire(buyNow)).toMatchObject({ ...finished, status: "FAILED_RESTORED" });
    expect(expire(closing)).toMatchObject({ ...finished, status: "SETTLEMENT_FAILED" });
    for (const settlement of [closing, buyNow]) {
      expect(expire({ ...settlement, sentAt: SENT_AT })).toMatchObject({
        ...finished,
        status: "SETTLEMENT_FAILED",
      });
    }
  });

  it("待つ時刻が期限を超えるなら、再び送らずに期限で終える", () => {
    expect(
      decideAfterPreparation(closingRound, {
        preparation: { outcome: "UNAVAILABLE", retryAt: nextDay(CREATED_AT, 1) },
        now: NOW,
      }),
    ).toMatchObject({ nextAttemptAt: nextDay(CREATED_AT, 0) });
    expect(
      decideDebit(withUnknownResult(closingRound), {
        outcome: "UNKNOWN",
        retryAt: nextDay(SENT_AT, 1),
      }),
    ).toMatchObject({ nextAttemptAt: nextDay(SENT_AT, 0) });
  });
});
