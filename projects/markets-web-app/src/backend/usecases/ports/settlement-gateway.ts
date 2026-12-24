import type BigNumber from "bignumber.js";

import type { RejectedUser } from "../../domain/settlement-plan.ts";

/** Pointsへ送る、一括精算の内容。 */
export interface DebitRequest {
  idempotencyKey: string;
  /**
   * 支払う落札者。1人以上とする。
   * 同じキーでは、いつも同じ内容を同じ並びで渡す。
   */
  winners: readonly {
    /** 固定した支払名義。 */
    pointsConnectionId: string;
    components: readonly { evaluationCriterionId: string; requiredAmount: BigNumber }[];
  }[];
}

/**
 * 送る準備の結果。
 * どの結果でも、一括精算の要求はまだ送っていない。
 */
export type DebitPreparation =
  /** 全員のAccess Tokenが有効で、すぐに送れる。 */
  | { outcome: "READY"; debit: PreparedDebit }
  /** 認可が無効な連携がある。 */
  | {
      outcome: "UNAUTHORIZED";
      pointsConnectionIds: string[];
      /** ほかの連携の更新が一時的な障害になり、Pointsが待つ時刻を示した場合だけ入る。 */
      retryAt?: Date;
    }
  /** 1回の実行で更新できる件数を超えたため、次の実行で続ける。 */
  | { outcome: "TOKENS_REMAINING" }
  /** 一時的な障害で、Access Tokenを更新できなかった。 */
  | TemporaryFailure<"UNAVAILABLE">;

/** 送る準備のできた一括精算。 */
export interface PreparedDebit {
  /**
   * 要求を送る。
   * 呼び出し側は、先に`sentAt`を保存する。
   * DPoP proofを使い切るため、1回だけ呼ぶ。
   */
  send(): Promise<DebitResult>;
  /**
   * `AUTHORIZATION_UNAVAILABLE`で拒否された落札者のトークンを、次の`prepare()`で判断できる状態にする。
   * 精算を作った後に更新したトークンなら確定失効とし、次の`prepare()`は`UNAUTHORIZED`で返す。
   * それ以外は期限切れとし、次の`prepare()`が更新する。
   * 以前の送信に結果不明がなければ、呼び出し側は先に`sentAt`を`NULL`へ戻して保存する。
   */
  rejectTokens(rejection: {
    /** 拒否された落札者の、`winners`での位置。 */
    winnerIndexes: readonly number[];
    settlementCreatedAt: Date;
  }): Promise<void>;
}

/** 一括精算を送った結果。 */
export type DebitResult =
  /** 全員分の引き落としが確定した。再送では、初回と同じ日時になる。 */
  | { outcome: "DEBITED"; debitedAt: Date }
  /**
   * 落札者ごとの理由で拒否され、全員分が反映されなかった。
   * 以前の送信が結果不明なら、`AUTHORIZATION_UNAVAILABLE`は、その送信が反映されていないことを示さない。
   */
  | { outcome: "REJECTED"; rejectedWinners: RejectedWinner[] }
  /** 評価軸の停止か不存在で拒否され、全員分が反映されなかった。 */
  | { outcome: "CRITERION_UNAVAILABLE"; cause: unknown }
  /** Pointsが、同じ要求では成功しない理由で拒否した。 */
  | { outcome: "PROCEDURE_FAILED"; cause: unknown }
  /** 回数制限により、引き落としの処理の前に拒否された。 */
  | TemporaryFailure<"RATE_LIMITED">
  /** 引き落とされたかが分からない。 */
  | TemporaryFailure<"UNKNOWN">;

/** 拒否された落札者。 */
export interface RejectedWinner {
  /** `winners`での0始まりの位置。 */
  index: number;
  reason: RejectedUser["reason"];
}

/** 時間を置けば解消しうる失敗。 */
interface TemporaryFailure<Outcome extends string> {
  outcome: Outcome;
  /** Pointsが`Retry-After`で示した、次に試してよい時刻。 */
  retryAt?: Date;
  /** 運用のログに残す例外。 */
  cause?: unknown;
}

/**
 * Pointsの一括精算の入口。
 * 外部への要求の上限に収めるため、1回の実行で`prepare()`と`send()`をそれぞれ1回だけ呼ぶ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#精算
 */
export interface SettlementGateway {
  /**
   * 落札者全員のAccess Tokenを送れる状態にし、一括精算の要求を組み立てる。
   * 期限が切れたトークンは、1回の上限まで更新する。
   */
  prepare(request: DebitRequest): Promise<DebitPreparation>;
}
