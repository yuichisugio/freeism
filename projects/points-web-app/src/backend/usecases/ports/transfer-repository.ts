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
 * `criteria`は存在する軸だけをIDを鍵として持ち、`recipients`は存在する宛先だけをユーザーIDを鍵として持つ。
 * `accounts`は、送信者と宛先の対象の軸の口座のうち存在するものとする。
 */
export interface TransferState {
  criteria: Map<string, TransferCriterion>;
  recipients: Map<string, PersonProfile>;
  accounts: Map<AccountKey, AccountState>;
}

/**
 * CSVの確定の単位を決めるために読む、譲渡の状態。
 * `distributingRecipientIds`は、宛先のうち、読んだ時刻で有効な自動分配の設定を持つ宛先とする。
 */
export interface TransferUnitState extends TransferState {
  distributingRecipientIds: ReadonlySet<string>;
}

/**
 * 譲渡の評価軸と宛先の組。
 */
export interface TransferTarget {
  evaluationCriterionId: string;
  recipientUserId: string;
}

/**
 * 譲渡の1回の確定。
 * `entries`は、確定する各行の引き落としの初回行と加算行を、行の順に並べたものとする。
 * `accountWrites`は、単位全体で口座ごとに1件へまとめた最終値とする。
 * `criteria`は計算に使った評価軸の`version`、`recipientUserIds`は利用中であることを照らす宛先を、それぞれ重複なく並べたものとする。
 * `distributingOrigin`は、受取人の自動分配を始める行（単位の最後の行）の引き落としの行IDと宛先とし、なければ`null`とする。
 * `distributingOrigin`の宛先を除いた宛先には、確定の時刻で有効な自動分配の設定がまだないことを照らす。
 * `result`は、`distributingOrigin`があれば続きの残る結果とし、最初の確定（`start`）では新しく保存し、CSVの2つ目以降の単位では保存した結果を書き直す。
 */
export interface TransferCommit<TData> {
  committedAt: number;
  entries: readonly NewLedgerEntry[];
  accountWrites: readonly AccountWrite[];
  criteria: readonly { id: string; version: number }[];
  recipientUserIds: readonly string[];
  distributingOrigin: { ledgerEntryId: string; recipientUserId: string } | null;
  result: IdempotencyResult<TData>;
  start: boolean;
}

/**
 * 確定の結果。
 * `COMMITTED_WITHOUT_FOLLOW_UP`は、受取人に確定の時刻で有効な自動分配の設定がないため、続きを登録せずに結果の続きを終えて確定した場合とする。
 * `PRECONDITION_CHANGED`は、読んだ後に口座・評価軸・宛先の利用状態・分配を始めない行の宛先の自動分配の設定のどれかが変わったか、位置が後の元取引か訂正の契機が先に確定したために、何も確定しなかった場合とする。
 * `DUPLICATE_INPUT`は、同じキーの結果か、同じキー・行番号の入力の行が先に確定していた場合とする。
 */
export type TransferCommitOutcome =
  | "COMMITTED"
  | "COMMITTED_WITHOUT_FOLLOW_UP"
  | "PRECONDITION_CHANGED"
  | "DUPLICATE_INPUT";

/**
 * 本人の譲渡が読む状態と、確定の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント譲渡する機能
 */
export interface TransferRepository {
  /**
   * 全組の評価軸・宛先・送信者と宛先のその軸の口座を、1回の読み取り用のbatchで返す。
   * フォームは1組、CSVは全行の組を渡す。
   */
  readStateForRows(request: {
    senderId: string;
    targets: readonly TransferTarget[];
  }): Promise<TransferState>;

  /**
   * `readStateForRows`の状態に、宛先のうち時刻`at`で有効な自動分配の設定を持つ宛先を加えて、1回の読み取り用のbatchで返す。
   * CSVの確定の直前に、確定の単位を分配を始める行で閉じるために使う。
   */
  readUnitStateForRows(request: {
    senderId: string;
    targets: readonly TransferTarget[];
    at: number;
  }): Promise<TransferUnitState>;

  /**
   * 送信者が同じ`Idempotency-Key`で確定した入力の行があるかを返す。
   */
  hasInputRows(senderId: string, idempotencyKey: string): Promise<boolean>;

  /**
   * 1行以上の譲渡の履歴・口座・冪等性の結果・受取人の分配の続きを、計算の前提を照らす1回のbatchで確定する。
   * フォームは1行、CSVは確定の単位の行を渡す。
   * 続きは、`distributingOrigin`の受取人に確定の時刻で有効な自動分配の設定があるときだけ登録する。
   */
  commit<TData>(commit: TransferCommit<TData>): Promise<TransferCommitOutcome>;
}
