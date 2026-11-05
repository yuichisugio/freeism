import type {
  AccountKey,
  AccountRef,
  AccountState,
  AccountWrite,
} from "../../domain/points/point-account-plan";
import type { NewLedgerEntry } from "../../domain/points/point-ledger-entry";
import type {
  MonthlyEvaluationSettingVersion,
  StoredSubstitutionSourceEvaluation,
  SubstitutionInputQuery,
} from "./monthly-evaluation-setting-repository";

/**
 * 未完了の訂正の契機の、進め方を決める状態。
 * `version`は契機を作った月別設定のバージョン、`targetVersions`は同じ付与先の月の全バージョン、`sourceVersions`は代用元の同じ月の全バージョンとし、どれも適用開始時刻の古い順とする。
 * 直接評価のバージョンの契機は、`sourceVersions`を空とする。
 * 未完了の契機は、冪等性の結果を持つ（結果は完了後の期限で消える）。
 * `waits`は、位置が前で段階1が未完了の契機（`earlierCorrections`）、そのうち閉包が未計算か代用元の軸を含む契機（`sourceCorrections`）、代用元の月を付与先にする未完了の契機（`sourceTrigger`）があるかとする。
 * `targetUnitTicks`は、付与先の軸の、指定した時点の最小単位とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
export interface CorrectionTriggerState {
  id: string;
  referenceAt: number;
  idempotencyResultId: string | null;
  correctionsCompleted: boolean;
  version: MonthlyEvaluationSettingVersion;
  targetVersions: MonthlyEvaluationSettingVersion[];
  sourceVersions: MonthlyEvaluationSettingVersion[];
  waits: { earlierCorrections: boolean; sourceCorrections: boolean; sourceTrigger: boolean };
  targetUnitTicks: bigint;
}

/**
 * 付与先の月の評価の元取引（直接評価の初回行と、代用評価の組の最初の根）。
 * 代用評価の組は、元評価とその軸、組を作った月別設定のバージョンを持つ。
 */
export interface MonthlyEvaluationOrigin {
  ledgerEntryId: string;
  entryType: "DIRECT_EVALUATION" | "SUBSTITUTION_EVALUATION";
  createdAt: number;
  substitutionSourceLedgerEntryId: string | null;
  substitutionSourceCriterionId: string | null;
  monthlyEvaluationSettingVersionId: string | null;
}

/**
 * 契機の付与先の月の元取引と、代用元の月の元評価。
 * `ownGroupRootKeys`は、契機のバージョンで作った組の根の受取先キーを、元評価ごとに持つ。
 * `evaluations`は採用中の元評価を`(createdAt, id)`の順に持ち、直接評価の契機では空とする。
 * `pendingSourceOriginIds`は、代用元の月の元取引のうち、初回の分配の続きが残るものとする。
 */
export interface CorrectionTriggerMonthInputs {
  origins: MonthlyEvaluationOrigin[];
  ownGroupRootKeys: Map<string, Set<string>>;
  evaluations: StoredSubstitutionSourceEvaluation[];
  pendingSourceOriginIds: Set<string>;
}

/**
 * 契機の1回の確定。
 * `entries`は作る代用評価の根の行とし、`newOriginLedgerEntryIds`はそのうち新しい組の最初の根の行IDを位置の順に持つ。
 * 新しい組には、同じbatchで続きの行と、代用元の軸`sourceEvaluationCriterionId`の記録を作る。
 * `finishesCorrections`の回では段階1を終えた時刻を、`completes`の回では契機の完了の時刻を付け、結果の残りを判定する。
 */
export interface CorrectionTriggerCommit {
  trigger: Pick<CorrectionTriggerState, "id" | "idempotencyResultId">;
  committedAt: number;
  entries: readonly NewLedgerEntry[];
  accountWrites: readonly AccountWrite[];
  newOriginLedgerEntryIds: readonly string[];
  sourceEvaluationCriterionId: string | null;
  finishesCorrections: boolean;
  completes: boolean;
}

/**
 * 契機の1回の確定の結果。
 * `ACCOUNT_CONFLICT`は読んだ後にほかの要求が口座を更新・作成した場合、`POSITION_INVERTED`は新しい組より位置が後の元取引か契機が先に確定していた場合とする。
 * `DUPLICATE_ROWS`は、同じ組の根が先に確定していた場合とする。
 */
export type CorrectionTriggerCommitOutcome =
  | "COMMITTED"
  | "ACCOUNT_CONFLICT"
  | "POSITION_INVERTED"
  | "DUPLICATE_ROWS";

/**
 * 訂正の契機の状態・入力の読み出しと、契機の進み具合の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
export interface CorrectionTriggerRepository {
  /**
   * 未完了の契機のIDを、位置`(referenceAt, id)`の古い順に上限件数まで返す。
   * `idempotencyResultId`を指定すると、その結果が作った契機だけを返す。
   */
  listOpenTriggerIds(filter: { idempotencyResultId?: string; limit: number }): Promise<string[]>;

  /**
   * 未完了の契機の状態を返し、完了した契機は`null`とする。
   * 付与先の軸の最小単位は、時点`unitAt`のバージョンとする。
   */
  findTrigger(triggerId: string, unitAt: number): Promise<CorrectionTriggerState | null>;

  /**
   * 契機の付与先の月の元取引と、代用元の月の元評価を、1回の読み出しで返す。
   * `input`が`null`（直接評価の契機）なら、代用元の月を読まない。
   */
  findMonthInputs(
    trigger: Pick<CorrectionTriggerState, "version">,
    input: SubstitutionInputQuery | null,
  ): Promise<CorrectionTriggerMonthInputs>;

  /**
   * 本人と評価軸の組の口座の現在値を返す。
   */
  findAccountStates(refs: readonly AccountRef[]): Promise<Map<AccountKey, AccountState>>;

  /**
   * 契機の1回分の行・口座・続き・軸と、契機の進み具合を1回のbatchで確定する。
   */
  commit(commit: CorrectionTriggerCommit): Promise<CorrectionTriggerCommitOutcome>;
}
