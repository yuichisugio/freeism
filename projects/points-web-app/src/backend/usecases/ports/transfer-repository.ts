import type BigNumber from "bignumber.js";

import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import type {
  AccountKey,
  AccountState,
  AccountWrite,
} from "../../domain/points/point-account-plan";
import type { NewLedgerEntry } from "../../domain/points/point-ledger-entry";
import type { PersonProfile } from "../../domain/users/points-user";

/**
 * 譲渡で読む評価軸の現在の状態。
 * `manageable`は送信者がその軸の管理者か`appAdmin`か、`minimumUnit`は現在の最小単位を表す。
 * `version`は、譲渡の許可と最小単位の変更を確定のbatchで照らすために使う。
 */
export interface TransferCriterion {
  id: string;
  name: string;
  isPublic: boolean;
  manageable: boolean;
  transferEnabled: boolean;
  minimumUnit: BigNumber;
  version: number;
}

/**
 * 譲渡の計算に使う、互いに整合する現在の状態。
 * `criterion`と`recipient`は、存在しなければ`null`とする。
 * `accounts`は、送信者と宛先のその軸の口座のうち存在するものとする。
 */
export interface TransferState {
  criterion: TransferCriterion | null;
  recipient: PersonProfile | null;
  accounts: Map<AccountKey, AccountState>;
}

/**
 * 譲渡の1回の確定。
 * `entries`は引き落としの初回行と加算行の順とし、`criterion`は計算に使った評価軸の`version`とする。
 * `result`は続きの残る冪等性の結果とし、引き落としの行を元取引として受取人の分配の続きを登録する。
 */
export interface TransferCommit<TData> {
  committedAt: number;
  entries: readonly [NewLedgerEntry, NewLedgerEntry];
  accountWrites: readonly AccountWrite[];
  criterion: { id: string; version: number };
  recipientUserId: string;
  result: IdempotencyResult<TData>;
}

/**
 * 確定の結果。
 * `PRECONDITION_CHANGED`は、読んだ後に口座・評価軸・宛先の利用状態のどれかが変わったか、位置が後の元取引か訂正の契機が先に確定したために、何も確定しなかった場合とする。
 */
export type TransferCommitOutcome = "COMMITTED" | "PRECONDITION_CHANGED";

/**
 * 本人の譲渡が読む状態と、確定の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント譲渡する機能
 */
export interface TransferRepository {
  /**
   * 評価軸・宛先・送信者と宛先のその軸の口座を、1回の読み取り用のbatchで返す。
   */
  readState(request: {
    senderId: string;
    evaluationCriterionId: string;
    recipientUserId: string;
  }): Promise<TransferState>;

  /**
   * 2行の履歴・口座・冪等性の結果・受取人の分配の続きを、計算の前提を照らす1回のbatchで確定する。
   */
  commit<TData>(commit: TransferCommit<TData>): Promise<TransferCommitOutcome>;
}
