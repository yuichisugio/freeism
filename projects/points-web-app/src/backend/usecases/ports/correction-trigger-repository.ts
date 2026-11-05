import type {
  AxisDependency,
  ClosureAxis,
  LedgerPosition,
} from "../../domain/distribution/correction-closure";
import type {
  AccountKey,
  AccountRef,
  AccountState,
  AccountWrite,
} from "../../domain/points/point-account-plan";
import type { LedgerEntryType, NewLedgerEntry } from "../../domain/points/point-ledger-entry";
import type { SubstitutionContribution } from "../../domain/substitution/substitution-roots";
import type { DistributionCommitOutcome, DistributionOrigin } from "./distribution-repository";
import type {
  MonthlyEvaluationSettingVersion,
  StoredSubstitutionSourceEvaluation,
  SubstitutionInputQuery,
} from "./monthly-evaluation-setting-repository";

/**
 * 未完了の訂正の契機の、種類によらない進み具合。
 * 未完了の契機は、冪等性の結果を持つ（結果は完了後の期限で消える）。
 * `waits`は、位置が前で段階1が未完了の契機（`earlierCorrections`）、位置を問わずほかに段階1が未完了で閉包が未計算か代用元の軸を含む契機（`sourceCorrections`）、代用元の月を付与先にする未完了の契機（`sourceTrigger`）があるかとする。
 * 後の2つは、段階2を持つ月別設定の契機だけが使い、受領の契機では`false`とする。
 * `closure`は段階1の閉包（未計算なら`null`）、`sweepCursor`は掃き出しで訂正を終えた最後の元取引の位置（まだなければ`null`）とする。
 * `earlierClosures`は、位置が前で段階1が未完了の契機の閉包（未計算なら`null`）とする。
 * `pendingGroupOriginLedgerEntryId`は、段階2で回をまたいで作っている途中の組の元取引（なければ`null`）とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
interface CorrectionTriggerProgress {
  id: string;
  referenceAt: number;
  idempotencyResultId: string | null;
  correctionsCompleted: boolean;
  closure: ClosureAxis[] | null;
  sweepCursor: LedgerPosition | null;
  earlierClosures: (ClosureAxis[] | null)[];
  pendingGroupOriginLedgerEntryId: string | null;
  waits: { earlierCorrections: boolean; sourceCorrections: boolean; sourceTrigger: boolean };
}

/**
 * 未完了の、月別設定のバージョンの契機の状態。
 * `version`は契機を作った月別設定のバージョン、`targetVersions`は同じ付与先の月の全バージョン、`sourceVersions`は代用元の同じ月の全バージョンとし、どれも適用開始時刻の古い順とする。
 * 直接評価のバージョンの契機は、`sourceVersions`を空とする。
 * `targetUnitTicks`は、付与先の軸の、指定した時点の最小単位とする。
 */
export interface MonthlyEvaluationTriggerState extends CorrectionTriggerProgress {
  kind: "MONTHLY_EVALUATION_SETTING";
  version: MonthlyEvaluationSettingVersion;
  targetVersions: MonthlyEvaluationSettingVersion[];
  sourceVersions: MonthlyEvaluationSettingVersion[];
  targetUnitTicks: bigint;
}

/**
 * 未完了の、受領の契機の状態。
 * `receiptLedgerEntryId`は受領の代表の初回行とし、同じ受領で受け取った初回行は`receipt_representative_ledger_entry_id`でこの行を指す。
 * `seeds`は閉包の種として、受領した対象（累計評価額へ反映するもの）の軸ごとに、元取引の位置が最も前のものを持つ。
 * 受領の契機の基準時刻は受領の時刻とし、段階1だけを持つ。
 */
export interface ReceiptTriggerState extends CorrectionTriggerProgress {
  kind: "RECEIPT";
  receiptLedgerEntryId: string;
  seeds: ClosureAxis[];
}

/**
 * 未完了の訂正の契機の状態。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
export type CorrectionTriggerState = MonthlyEvaluationTriggerState | ReceiptTriggerState;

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
 * `pendingGroupOriginLedgerEntryId`は、この回の後に作り途中で残る組の元取引（なければ`null`）とし、毎回の確定で契機に保存する。
 */
export interface CorrectionTriggerCommit {
  trigger: Pick<CorrectionTriggerState, "id" | "idempotencyResultId">;
  committedAt: number;
  entries: readonly NewLedgerEntry[];
  accountWrites: readonly AccountWrite[];
  newOriginLedgerEntryIds: readonly string[];
  sourceEvaluationCriterionId: string | null;
  pendingGroupOriginLedgerEntryId: string | null;
  finishesCorrections: boolean;
  completes: boolean;
}

/**
 * 契機の1回の確定の結果。
 * `ACCOUNT_CONFLICT`は読んだ後にほかの要求が口座を更新・作成した場合、`POSITION_INVERTED`は新しい組より位置が後の元取引か契機が先に確定していた場合とする。
 * `SOURCE_CHANGING`は、根を読んだ後に、代用元の軸を変え得る契機（`waits.sourceCorrections`と同じ条件）ができていた場合とする。
 * `DUPLICATE_ROWS`は、同じ組の根が先に確定していた場合とする。
 */
export type CorrectionTriggerCommitOutcome =
  | "COMMITTED"
  | "ACCOUNT_CONFLICT"
  | "POSITION_INVERTED"
  | "SOURCE_CHANGING"
  | "DUPLICATE_ROWS";

/**
 * 訂正する元取引の、確定済みの1行。
 * `recipientKey`は保存した受取先キー、`userId`は今の増減対象の本人、`receivedAt`は初回行の受領日時（未受領と初回行でない行は`null`）とする。
 */
export interface CorrectedOriginRow {
  id: string;
  entryType: LedgerEntryType;
  correctionTriggerId: string | null;
  targetLedgerEntryId: string;
  previousLedgerEntryId: string | null;
  parentLedgerEntryId: string | null;
  substitutionSourceLedgerEntryId: string | null;
  recipientKey: string | null;
  userId: string | null;
  receivedAt: number | null;
  deltaTicks: bigint;
  affectsEvaluationTotal: boolean;
  evaluationMonth: string | null;
}

/**
 * 訂正の契機の条件で計算し直す、1つの元取引。
 * 基準時刻・配る軸・分配方式・最小単位・対象月は、`DistributionOrigin`と同じく元取引の基準時刻から選ぶ。
 * `entryType`は元取引の初回行の種別、`rows`は元取引の全行（初回行と訂正の行）とする。
 * `monthVersions`は、元取引の付与先の軸・対象月の月別設定のバージョンのうち、契機の基準時刻までに適用を始めたものを、適用開始時刻の古い順に持つ。
 * `substitutionSource`は代用評価の組の元評価とし、元評価の軸と、元評価から各受取先が受けた今の額を持つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#元の分配時点の条件での再計算
 */
export interface CorrectedOrigin extends Pick<
  DistributionOrigin,
  | "originLedgerEntryId"
  | "referenceAt"
  | "affectsEvaluationTotal"
  | "evaluationCriterionId"
  | "mode"
  | "unitTicks"
  | "evaluationMonth"
> {
  entryType: LedgerEntryType;
  rows: CorrectedOriginRow[];
  monthVersions: MonthlyEvaluationSettingVersion[];
  substitutionSource: {
    ledgerEntryId: string;
    evaluationCriterionId: string;
    contributions: readonly SubstitutionContribution[];
  } | null;
}

/**
 * 1つの元取引の訂正の、1回の確定。
 * `weightCriterionIds`は、その実行で重みを読んだ計算元の軸とする。
 * `cursor`を渡した回（元取引の最後の回）では、同じbatchで契機の掃き出しのカーソルをその位置へ進める。
 */
export interface OriginCorrectionCommit {
  triggerId: string;
  committedAt: number;
  entries: readonly NewLedgerEntry[];
  accountWrites: readonly AccountWrite[];
  origin: Pick<DistributionOrigin, "originLedgerEntryId" | "referenceAt">;
  weightCriterionIds: readonly string[];
  cursor: LedgerPosition | null;
}

/**
 * 1つの元取引の訂正の1回の確定の結果。
 * `TARGET_CLAIMED`は、本人が未確定として差額を書く対象が、読んだ後に受領されていた場合とする。
 */
export type OriginCorrectionCommitOutcome = DistributionCommitOutcome | "TARGET_CLAIMED";

/**
 * 掃き出しの次の候補。
 * `waits`は、初回の分配が未完了のため、訂正せずに待つ元取引かを表す。
 */
export interface SweepCandidate {
  position: LedgerPosition;
  waits: boolean;
}

/**
 * 訂正の契機の状態・入力の読み出しと、契機の進み具合の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
export interface CorrectionTriggerRepository {
  /**
   * 未完了の契機のIDを、位置`(referenceAt, id)`の古い順に上限件数まで返す。
   * `idempotencyResultId`を指定すると、その結果が作った契機だけを返し、`before`を指定すると、位置がそれより前の契機だけを返す。
   */
  listOpenTriggerIds(filter: {
    idempotencyResultId?: string;
    before?: LedgerPosition;
    limit: number;
  }): Promise<string[]>;

  /**
   * 冪等性の結果に残る未完了の契機と続きのうち、位置が最も前のものの位置を返し、なければ`null`とする。
   * 結果の契機と続きを待たせる、位置が前のほかの作業を探すために使う。
   */
  findEarliestOpenPosition(idempotencyResultId: string): Promise<LedgerPosition | null>;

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
    trigger: Pick<MonthlyEvaluationTriggerState, "version">,
    input: SubstitutionInputQuery | null,
  ): Promise<CorrectionTriggerMonthInputs>;

  /**
   * 本人と評価軸の組の口座の現在値を返す。
   */
  findAccountStates(refs: readonly AccountRef[]): Promise<Map<AccountKey, AccountState>>;

  /**
   * 契機の1回分の行・口座・続き・軸と、契機の進み具合を1回のbatchで確定する。
   * 新しい組を作る回は、代用元の軸を変え得る契機がないことを同じbatchで確かめる。
   */
  commit(commit: CorrectionTriggerCommit): Promise<CorrectionTriggerCommitOutcome>;

  /**
   * 閉包の軸を、その軸の位置以後に計算元として読んだ、累計評価額へ反映する元取引を、配る軸ごとに位置が最も前の1件ずつ返す。
   * 位置が閉包の最も前の位置以後の、未完了の初回の分配も、読む軸を`null`として配る軸ごとに1件ずつ返す。
   * どちらも、位置が契機`trigger`より前の元取引だけとする。
   */
  findClosureDependencies(
    trigger: LedgerPosition,
    closure: readonly ClosureAxis[],
  ): Promise<AxisDependency[]>;

  /**
   * 契機の閉包を保存する。
   */
  saveClosure(triggerId: string, closure: readonly ClosureAxis[]): Promise<void>;

  /**
   * 掃き出しの、位置がカーソルより後で`until`以前の次の候補（未完了の初回の分配と、汚れた元取引）を、1回の読み出しで返す。
   * 汚れは、閉包の軸ごとに、位置がカーソル以前の元取引に契機の行（差額が0でなく、累計評価額へ反映する行）があるかで判定する。
   * 重みの軸では、その軸を重みに読んだ元取引を、代用元の軸では、元評価に契機の行がある代用評価の組を汚れとする。
   * 受領の契機（`receipt`）では、次の元取引も候補にする。
   * (a) 受領した対象の元取引。
   * (a′) 受領した対象の受取先キーを持つ未受領の対象の元取引（受領の後に、位置が前の文脈で生じた対象を本人へ移す）。
   * (b) 種の軸を、種の位置より後に重みとして読んだ元取引。
   * (c) 受領した対象を含む元取引を元評価にする、代用評価の組。
   * 同じ位置の元取引は、初回の分配が未完了なら待つ候補とし、候補がなければ`null`を返す。
   */
  findSweepCandidate(sweep: {
    triggerId: string;
    cursor: LedgerPosition | null;
    until: LedgerPosition;
    closure: readonly ClosureAxis[];
    receipt: Pick<ReceiptTriggerState, "receiptLedgerEntryId" | "seeds"> | null;
  }): Promise<SweepCandidate | null>;

  /**
   * 訂正する元取引と、その全行・月別設定のバージョン・代用の元評価を、1回の読み出しで返す。
   * 月別設定のバージョンは、契機`trigger`の基準時刻までに適用を始めたものとする。
   */
  findCorrectedOrigin(
    originLedgerEntryId: string,
    trigger: LedgerPosition,
  ): Promise<CorrectedOrigin>;

  /**
   * 訂正の1回分の行・口座・軸と、最後の回では契機のカーソルを、1回のbatchで確定する。
   * 本人が未確定として差額を書く既存の対象が、読んだ後に受領されていれば確定しない。
   */
  commitCorrection(commit: OriginCorrectionCommit): Promise<OriginCorrectionCommitOutcome>;
}
