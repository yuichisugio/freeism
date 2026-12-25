import { nanoid } from "nanoid";

import type { PayingWinner, RejectedUser } from "../../domain/settlement-plan.ts";
import type { PendingSettlement, SettlementProgress } from "../ports/auction-room-repository.ts";
import type { DebitPreparation, DebitResult } from "../ports/settlement-gateway.ts";

/**
 * 精算の結果から、次に保存する内容を決める。
 * D1とPointsには触れない。
 *
 * 二重の引き落としを防ぐため、候補の変更・新しいキー・確保の復元は、以前の送信が反映されていないと分かる場合だけ行う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#精算
 * @see ./decide-settlement.test.ts
 */

/** Pointsが、同じキーの再送に初回と同じ結果を返す期間。 */
const RESEND_GUARANTEE_MS = 24 * 60 * 60 * 1000;

/**
 * 再送をやめる、期限までの余裕。
 * 期限の後にPointsへ届くと、新規の処理として二重に引き落とされる。
 */
const RESEND_MARGIN_MS = 5 * 60 * 1000;

/**
 * `Retry-After`がないときの、次の試行までの間隔。
 * 送信中に次の試行が重ならないように、一括精算の待機時間の上限より長くする。
 */
const RETRY_INTERVAL_MS = 60 * 1000;

/** 計算した落札者へ、まとめて引き落とす1回分の精算。 */
export interface SettlementRound {
  settlement: PendingSettlement;
  /** 除外した人を除いて、支払う落札者を要求と同じ並びで求める。 */
  calculatePlan: (rejectedUsers: readonly RejectedUser[]) => PayingWinner[];
}

/**
 * 期限を過ぎた精算を終える内容を求める。
 * 期限の前なら`null`を返す。
 */
export function expireSettlement(
  settlement: PendingSettlement,
  now: Date,
): SettlementProgress | null {
  if (now < findDeadline(settlement)) return null;
  const isRestorable = settlement.purchase !== null && settlement.sentAt === null;
  return finish(settlement, isRestorable ? "FAILED_RESTORED" : "SETTLEMENT_FAILED");
}

/** 送る準備が整わなかった場合に、保存する内容を求める。 */
export function decideAfterPreparation(
  round: SettlementRound,
  { preparation, now }: { preparation: Exclude<DebitPreparation, { outcome: "READY" }>; now: Date },
): SettlementProgress {
  const { settlement } = round;
  switch (preparation.outcome) {
    case "TOKENS_REMAINING":
      return keep(settlement, now);
    case "UNAVAILABLE":
      return wait(settlement, now, preparation.retryAt);
    case "UNAUTHORIZED": {
      const { pointsConnectionIds, retryAt } = preparation;
      if (settlement.sentAt) return wait(settlement, now, retryAt);
      const unauthorizedUsers = round
        .calculatePlan(settlement.rejectedUsers)
        .filter(({ pointsConnectionId }) => pointsConnectionIds.includes(pointsConnectionId))
        .map(({ userId }) => ({ userId, reason: "AUTHORIZATION_UNAVAILABLE" as const }));
      return exclude(round, unauthorizedUsers, retryAt ?? now);
    }
  }
}

/**
 * 送る直前に保存する内容を求める。
 * 次の試行時刻を先に進めるため、送信中に処理が消えても、間隔の後に結果不明として確かめる。
 */
export function decideSending(
  settlement: PendingSettlement,
  now: Date,
): { canSend: boolean; progress: SettlementProgress } {
  const isTooLate = settlement.sentAt !== null && now > findLastResendTime(settlement);
  const sent = { ...settlement, sentAt: settlement.sentAt ?? now };
  return { canSend: !isTooLate, progress: wait(sent, now) };
}

/**
 * 一括精算を送った結果から、保存する内容を求める。
 * `round`には、今回の送信を始める前に読んだ精算を渡す。
 */
export function decideAfterDebit(
  round: SettlementRound,
  {
    result,
    sentAt,
    now,
  }: {
    result: DebitResult;
    /** 送る直前に保存した、最初の送信の日時。 */
    sentAt: Date;
    now: Date;
  },
): SettlementProgress {
  // 今回の要求が処理されていないと分かれば、`sentAt`を今回の送信の前の値へ戻す。
  const { settlement } = round;
  const sent = { ...settlement, sentAt };
  switch (result.outcome) {
    case "DEBITED":
      return { ...finish(sent, "SETTLED"), debitedAt: result.debitedAt };
    case "UNKNOWN":
      return wait(sent, now, result.retryAt);
    case "RATE_LIMITED":
      return wait(settlement, now, result.retryAt);
    case "PROCEDURE_FAILED":
      return finish(sent, "SETTLEMENT_FAILED");
    case "CRITERION_UNAVAILABLE":
      return finish(sent, settlement.purchase ? "FAILED_RESTORED" : "SETTLEMENT_FAILED");
    case "REJECTED": {
      const { rejectedWinners } = result;
      const isUnauthorized = rejectedWinners.some(
        ({ reason }) => reason === "AUTHORIZATION_UNAVAILABLE",
      );
      // 認可の拒否は、同じキーの結果を照合する前にも起きるため、以前の送信が反映されたかを示さない。
      if (isUnauthorized && settlement.sentAt) return wait(settlement, now);

      const winners = round.calculatePlan(settlement.rejectedUsers);
      const insufficientUsers = rejectedWinners
        .filter(({ reason }) => reason === "INSUFFICIENT_BALANCE")
        .map(({ index, reason }) => ({ userId: winners[index]!.userId, reason }));
      return insufficientUsers.length > 0
        ? exclude(round, insufficientUsers, now)
        : keep(settlement, now);
    }
  }
}

// --------------------------------------------------

/** 要求の結果が分かるまで、同じ要求とキーのまま続ける。 */
function keep(
  { idempotencyKey, sentAt, rejectedUsers }: PendingSettlement,
  nextAttemptAt: Date,
): SettlementProgress {
  return {
    status: "DEBITING",
    idempotencyKey,
    sentAt,
    debitedAt: null,
    rejectedUsers,
    nextAttemptAt,
  };
}

/** 示された時刻か一定の間隔の後まで待ち、期限までに試せなければ、期限に終える。 */
function wait(settlement: PendingSettlement, now: Date, retryAt?: Date): SettlementProgress {
  const nextAttemptAt = retryAt ?? new Date(now.getTime() + RETRY_INTERVAL_MS);
  const lastAttemptAt = settlement.sentAt
    ? findLastResendTime(settlement)
    : findDeadline(settlement);
  return keep(settlement, nextAttemptAt > lastAttemptAt ? findDeadline(settlement) : nextAttemptAt);
}

/** 除外する人を記録し、残る落札者への新しい要求に置き換える。 */
function exclude(
  { settlement, calculatePlan }: SettlementRound,
  excludedUsers: readonly RejectedUser[],
  nextAttemptAt: Date,
): SettlementProgress {
  const replaced = {
    ...settlement,
    rejectedUsers: [...settlement.rejectedUsers, ...excludedUsers],
  };
  if (settlement.purchase) return finish(replaced, "FAILED_RESTORED");
  if (calculatePlan(replaced.rejectedUsers).length === 0) return finish(replaced, "SETTLED");
  return keep({ ...replaced, idempotencyKey: nanoid(), sentAt: null }, nextAttemptAt);
}

function finish(
  { idempotencyKey, sentAt, rejectedUsers }: PendingSettlement,
  status: Exclude<SettlementProgress["status"], "DEBITING">,
): SettlementProgress {
  return { status, idempotencyKey, sentAt, debitedAt: null, rejectedUsers, nextAttemptAt: null };
}

/** 自動で続ける期限を求める。 */
function findDeadline({ sentAt, createdAt }: PendingSettlement): Date {
  return new Date((sentAt ?? createdAt).getTime() + RESEND_GUARANTEE_MS);
}

function findLastResendTime(settlement: PendingSettlement): Date {
  return new Date(findDeadline(settlement).getTime() - RESEND_MARGIN_MS);
}
