import type {
  DirectEvaluationEntryView,
  DirectEvaluationResultData,
} from "../../domain/direct-evaluations/direct-evaluation";
import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import type { MonthlyEvaluationMode } from "../../domain/monthly-evaluation-settings/monthly-evaluation-setting";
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
 * 直接評価の1回の確定。
 * `entries`は単位の各件の初回行、`originLedgerEntryIds`はその中で分配を始め得る件の行IDとする。
 * `result`は確定後の冪等性の結果とし、最初の単位（`start`）ではそのまま保存し、後の単位では`appendedEntries`を保存した結果の`entries`へ書き足す。
 */
export type DirectEvaluationUnitCommit = {
  committedAt: number;
  entries: readonly NewLedgerEntry[];
  accountWrites: readonly AccountWrite[];
  originLedgerEntryIds: readonly string[];
  result: IdempotencyResult<DirectEvaluationResultData>;
} & ({ start: true } | { start: false; appendedEntries: readonly DirectEvaluationEntryView[] });

/**
 * 1回の確定の結果。
 * `ACCOUNT_CONFLICT`は読んだ後にほかの要求が口座を更新・作成した場合、`DUPLICATE_INPUT`は同じキーの同じ件か結果が先に確定していた場合とする。
 */
export type DirectEvaluationCommitOutcome = "COMMITTED" | "ACCOUNT_CONFLICT" | "DUPLICATE_INPUT";

/**
 * 直接評価の確認・登録が読む設定・連携と、確定の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸ポイントの加算減算
 */
export interface DirectEvaluationRepository {
  /**
   * 評価軸の評価対象月ごとに、`at`以下で最新の月別設定のバージョンの評価方式を返す。
   * バージョンのない月は、直接評価（`DIRECT`）とする。
   */
  findMonthlyEvaluationModes(
    evaluationCriterionId: string,
    evaluationMonths: readonly string[],
    at: number,
  ): Promise<Map<string, MonthlyEvaluationMode>>;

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
   * 本人と評価軸の組の口座の現在値を返す。
   */
  findAccountStates(refs: readonly AccountRef[]): Promise<Map<AccountKey, AccountState>>;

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
