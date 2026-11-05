import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import type {
  AccountKey,
  AccountRef,
  AccountState,
  AccountWrite,
} from "../../domain/points/point-account-plan";
import type { NewLedgerEntry } from "../../domain/points/point-ledger-entry";

/**
 * 照合で見つかった、接続先のAccountsユーザー。
 */
export interface AccountsUserRef {
  connectionId: string;
  accountsUserId: string;
}

/**
 * 確定の単位を決めるために、確定の直前に読む状態。
 * `distributingUserIds`は、読んだ受取人のうち、読んだ時刻で有効な自動分配の設定を持つ本人とする。
 */
export interface DirectEvaluationUnitState {
  accounts: Map<AccountKey, AccountState>;
  distributingUserIds: ReadonlySet<string>;
}

/**
 * 直接評価の1回の確定。
 * `entries`は単位の各件の初回行、`originLedgerEntryIds`はその中で分配を始める件（単位の最後の件）の行IDとする。
 * 続きは、分配を始める件のうち、受取人に確定の時刻で有効な自動分配の設定がある件だけを登録する。
 * `undistributedRecipientUserIds`は、分配を始めない正の即時受領の件の受取人とし、確定の時刻で有効な自動分配の設定がまだないことを照らす。
 * `result`は確定後の冪等性の結果とし、最初の単位（`start`）ではそのまま保存し、後の単位では保存した結果を`result`で書き直す。
 */
export interface DirectEvaluationUnitCommit {
  committedAt: number;
  entries: readonly NewLedgerEntry[];
  accountWrites: readonly AccountWrite[];
  originLedgerEntryIds: readonly string[];
  undistributedRecipientUserIds: readonly string[];
  result: IdempotencyResult;
  start: boolean;
}

/**
 * 1回の確定の結果。
 * `ACCOUNT_CONFLICT`は読んだ後にほかの要求が口座を更新・作成した場合、`DUPLICATE_INPUT`は同じキーの同じ件か結果が先に確定していた場合とする。
 * `POSITION_INVERTED`は、確定の時刻と最初の行IDの位置より後の元取引か訂正の契機が先に確定していた場合とする。
 * `DISTRIBUTION_SETTING_CHANGED`は、分配を始めない件の受取人の自動分配の設定が読んだ後に有効になった場合とする。
 * `COMMITTED_WITHOUT_FOLLOW_UP`は、分配を始める件の続きを1件も登録せずに、結果の続きを終えて確定した場合とする。
 */
export type DirectEvaluationCommitOutcome =
  | "COMMITTED"
  | "COMMITTED_WITHOUT_FOLLOW_UP"
  | "ACCOUNT_CONFLICT"
  | "DUPLICATE_INPUT"
  | "POSITION_INVERTED"
  | "DISTRIBUTION_SETTING_CHANGED";

/**
 * 直接評価の確認・登録が読む連携と、確定の保存先。
 * 月の評価方式は、月別設定の保存先から読む。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸ポイントの加算減算
 */
export interface DirectEvaluationRepository {
  /**
   * 接続先のAccountsユーザーと連携したPointsの本人を、1回の読み出しで返す。
   * 結果の鍵は`accountsUserKeyOf`で作る。
   */
  findLinkedUserIds(users: readonly AccountsUserRef[]): Promise<Map<string, string>>;

  /**
   * 操作者が同じ`Idempotency-Key`で確定した入力の行があるかを返す。
   */
  hasInputRows(actorUserId: string, idempotencyKey: string): Promise<boolean>;

  /**
   * 本人と評価軸の組の口座の現在値と、受取人のうち時刻`at`で有効な自動分配の設定を持つ本人を、1回の読み取り用のbatchで返す。
   */
  readUnitState(request: {
    accounts: readonly AccountRef[];
    recipientUserIds: readonly string[];
    at: number;
  }): Promise<DirectEvaluationUnitState>;

  /**
   * 単位の初回行・口座・冪等性の結果・続きの元取引を1回のbatchで確定する。
   */
  commitUnit(commit: DirectEvaluationUnitCommit): Promise<DirectEvaluationCommitOutcome>;
}

/**
 * 連携の引き当ての結果を引く鍵を作る。
 */
export function accountsUserKeyOf({ connectionId, accountsUserId }: AccountsUserRef): string {
  return JSON.stringify([connectionId, accountsUserId]);
}
