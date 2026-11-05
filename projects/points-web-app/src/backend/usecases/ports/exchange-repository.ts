import type BigNumber from "bignumber.js";

import type { ExchangeRate, ExchangeRatePair } from "../../domain/exchange-rates/exchange-rate";
import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import type {
  AccountKey,
  AccountState,
  AccountWrite,
} from "../../domain/points/point-account-plan";
import type { NewLedgerEntry } from "../../domain/points/point-ledger-entry";

/**
 * 交換で読む評価軸の現在の状態。
 * `manageable`は交換する本人がその軸の管理者か`appAdmin`か、`minimumUnit`は現在の最小単位を表す。
 * `version`は、交換の許可と最小単位の変更を確定のbatchで照らすために使う。
 */
export interface ExchangeCriterion {
  id: string;
  name: string;
  isPublic: boolean;
  manageable: boolean;
  exchangeEnabled: boolean;
  minimumUnit: BigNumber;
  version: number;
}

/**
 * 交換の計算に使う、互いに整合する現在の状態。
 * `criteria`は存在する軸だけをIDを鍵として持ち、`rates`は存在する倍率だけを`pairKeyOf()`の鍵として持つ。
 * `accounts`は、本人の対象の軸の口座のうち存在するものとする。
 */
export interface ExchangeState {
  criteria: Map<string, ExchangeCriterion>;
  rates: Map<string, ExchangeRate>;
  accounts: Map<AccountKey, AccountState>;
}

/**
 * 交換の1回の確定。
 * `entries`は、確定する各行の引き落としの初回行と加算行を、行の順に並べたものとする。
 * `accountWrites`は、単位全体で口座ごとに1件へまとめた最終値とする。
 * `criterionVersions`と`rates`は、計算に使った評価軸と倍率の`version`を重複なく並べたものとする。
 * `result`は、最初の確定（`start`）では新しく保存し、CSVの2つ目以降の単位では保存した結果を書き直す。
 */
export interface ExchangeCommit<TData> {
  committedAt: number;
  entries: readonly NewLedgerEntry[];
  accountWrites: readonly AccountWrite[];
  criterionVersions: readonly { id: string; version: number }[];
  rates: readonly (ExchangeRatePair & { version: number })[];
  result: IdempotencyResult<TData>;
  start: boolean;
}

/**
 * 確定の結果。
 * `PRECONDITION_CHANGED`は、読んだ後に口座・評価軸・倍率のどれかが変わったか、位置が後の元取引か訂正の契機が先に確定したために、何も確定しなかった場合とする。
 * `DUPLICATE_INPUT`は、同じキーの結果か、同じキー・行番号の入力の行が先に確定していた場合とする。
 */
export type ExchangeCommitOutcome = "COMMITTED" | "PRECONDITION_CHANGED" | "DUPLICATE_INPUT";

/**
 * 本人の交換が読む状態と、確定の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 */
export interface ExchangeRepository {
  /**
   * 全方向の両軸・その方向の倍率・本人の対象の軸の口座を、1回の読み取り用のbatchで返す。
   * フォームは1方向、CSVは全行の方向を渡す。
   */
  readStateForRows(request: {
    userId: string;
    pairs: readonly ExchangeRatePair[];
  }): Promise<ExchangeState>;

  /**
   * 本人が同じ`Idempotency-Key`で確定した入力の行があるかを返す。
   */
  hasInputRows(userId: string, idempotencyKey: string): Promise<boolean>;

  /**
   * 1行以上の交換の履歴・口座・冪等性の結果を、計算の前提を照らす1回のbatchで確定する。
   * フォームは1行、CSVは確定の単位の行を渡す。
   */
  commit<TData>(commit: ExchangeCommit<TData>): Promise<ExchangeCommitOutcome>;
}
