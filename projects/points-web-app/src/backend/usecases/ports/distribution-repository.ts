import type { DistributionBasis } from "../../domain/auto-distribution/auto-distribution-setting";
import type { CommittedDistributionRow } from "../../domain/distribution/commit-units";
import type { LedgerPosition } from "../../domain/distribution/correction-closure";
import type { AutoDistributionMode } from "../../domain/evaluation-criteria/evaluation-criterion";
import type { IdempotencyOperation } from "../../domain/idempotency/idempotency-result";
import type {
  AccountKey,
  AccountRef,
  AccountState,
  AccountWrite,
} from "../../domain/points/point-account-plan";
import type { NewLedgerEntry } from "../../domain/points/point-ledger-entry";

/**
 * 元取引の受取（分配の木の根）。
 * `recipientKey`は、受領した根なら受領した本人の受取先キーとする。
 */
export interface DistributionRoot {
  ledgerEntryId: string;
  recipientKey: string;
  receivedTicks: bigint;
}

/**
 * 続きが残る元取引の、分配の計算に使う確定済みの情報。
 * `referenceAt`は元取引の初回行の確定日時（分配の基準時刻）とし、位置は`(referenceAt, originLedgerEntryId)`とする。
 * 根は元取引の受取とし、評価が起点なら元取引の行、譲渡が起点なら受取人への加算の行とする。
 * 代用評価の組は、受取先ごとの根を持ち、どの根も最初の根を元取引にする。
 * `rootsPending`は、組を作る訂正の契機が、その組を回をまたいで作っている途中で、根がまだ揃っていないことを表す。
 * `evaluationMonth`は分配の行の対象月とし、評価が起点なら元取引の対象月、譲渡が起点なら基準時刻のUTCの年月（`YYYY-MM`）とする。
 * 配る軸の分配方式と最小単位は、基準時刻のバージョンとする。
 * `operation`は続きを持つ冪等性の結果の操作とし、分配で増減を受けた本人へ、元の操作の結果として通知するために使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配を始める時点
 */
export interface DistributionOrigin {
  originLedgerEntryId: string;
  referenceAt: number;
  idempotencyResultId: string;
  operation: IdempotencyOperation;
  affectsEvaluationTotal: boolean;
  evaluationCriterionId: string;
  mode: AutoDistributionMode;
  unitTicks: bigint;
  evaluationMonth: string;
  roots: DistributionRoot[];
  rootsPending: boolean;
  committedRows: CommittedDistributionRow[];
}

/**
 * 基準時刻の有効な本人設定と、その登録。
 * `distributionValueTicks`は、割合も固定額も設定の値をticksにした値とする。
 */
export interface RegisteredDistributorSetting {
  distributionBasis: DistributionBasis;
  distributionValueTicks: bigint;
  targets: { pointPackageId: string; weight: number }[];
}

/**
 * 計算元の軸の、元取引の位置での重みと待機の判定。
 * `weights`は基準時刻で利用中の軸だけを持ち、停止中の軸は含めない。
 * `waitingCriterionIds`は、利用中の軸のうち、位置が前の未完了の元取引が配る軸と、位置が前で段階1が未完了の訂正の契機の閉包の軸とする。
 * 閉包が未計算の契機があれば、利用中の全部の軸とする。
 */
export interface CriterionWeightSnapshot {
  weights: Map<string, Map<string, bigint>>;
  waitingCriterionIds: string[];
}

/**
 * 1回の確定の結果。
 * `ACCOUNT_CONFLICT`は読んだ後にほかの要求が口座を更新・作成した場合、`DUPLICATE_ROWS`は同じ行が先に確定していた場合とする。
 */
export type DistributionCommitOutcome = "COMMITTED" | "ACCOUNT_CONFLICT" | "DUPLICATE_ROWS";

/**
 * 分配のエンジンが読む設定・重みと、1回の確定の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配再分配訂正の共通ルール
 */
export interface DistributionRepository {
  /**
   * 続きが残る元取引のIDを、位置`(referenceAt, originLedgerEntryId)`の古い順に上限件数まで返す。
   * `idempotencyResultId`を指定すると、その結果の元取引だけを返し、`before`を指定すると、位置がそれより前の元取引だけを返す。
   */
  listFollowUpOrigins(filter: {
    idempotencyResultId?: string;
    before?: LedgerPosition;
    limit: number;
  }): Promise<string[]>;

  /**
   * 続きが残る元取引と、その確定済みの分配の行を返す。
   * 続きの行がない（全段階を確定済みの）元取引と、基準時刻以下の配る軸のバージョンがない元取引は`null`とする。
   */
  findOrigin(originLedgerEntryId: string): Promise<DistributionOrigin | null>;

  /**
   * 本人ごとに、基準時刻以下で最新の自動分配設定を返す。
   * 設定がない・無効・登録0件の本人は、結果に含めない。
   */
  listDistributorSettings(
    userIds: readonly string[],
    referenceAt: number,
  ): Promise<Map<string, RegisteredDistributorSetting>>;

  /**
   * 計算元の軸ごとに、元取引の位置での受取先キーごとの重みを返す。
   * 重みは、今回の元取引の行を含めずに、位置より前の元取引の行を、帰属を位置に固定して合計する。
   * 訂正の行は、契機の位置`(reference_at, id)`が文脈の位置`context`以下のときだけ数える。
   * `context`は、初回の分配では元取引の位置、契機の訂正ではその契機の位置とし、元取引の位置以後とする。
   * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#宛先と配分の重み
   */
  findCriterionWeights(
    origin: Pick<DistributionOrigin, "originLedgerEntryId" | "referenceAt">,
    evaluationCriterionIds: readonly string[],
    context: LedgerPosition,
  ): Promise<CriterionWeightSnapshot>;

  /**
   * 本人と評価軸の組の口座の現在値を返す。
   */
  findAccountStates(refs: readonly AccountRef[]): Promise<Map<AccountKey, AccountState>>;

  /**
   * 履歴と口座を1回のbatchで確定する。
   * 同じbatchで、その実行で読んだ計算元の軸`weightCriterionIds`を、元取引が重みに使った軸として重ねずに記録する。
   * `completion`を渡した回では、同じbatchで元取引の続きを消し、冪等性の結果を完了にする。
   * 同じbatchで、増減を受けた本人へ、続きの冪等性の結果を確定元とするポイントの結果を通知する。
   */
  commit(input: {
    committedAt: number;
    entries: readonly NewLedgerEntry[];
    accountWrites: readonly AccountWrite[];
    origin: Pick<
      DistributionOrigin,
      "originLedgerEntryId" | "referenceAt" | "idempotencyResultId" | "operation"
    >;
    weightCriterionIds: readonly string[];
    completion: { idempotencyResultId: string } | null;
  }): Promise<DistributionCommitOutcome>;
}
