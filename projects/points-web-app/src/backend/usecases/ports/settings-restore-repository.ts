import type {
  AutoDistributionSettings,
  AutoDistributionSettingVersion,
} from "../../domain/auto-distribution/auto-distribution-setting";
import type {
  ExchangeRate,
  ExchangeRateChange,
  ExchangeRatePair,
} from "../../domain/exchange-rates/exchange-rate";
import type { IdempotencyResult } from "../../domain/idempotency/idempotency-result";
import type {
  EvaluationCriterionUpdate,
  ManagedEvaluationCriterion,
  NewEvaluationCriterion,
} from "./evaluation-criterion-repository";
import type {
  ManagedPointPackage,
  NewPointPackage,
  PointPackageUpdate,
} from "./point-package-repository";
import type { ProfileSettingsUpdate } from "./user-repository";

/**
 * 設定復元の計画で読む対象のID。
 * `pointAccountEvaluationCriterionIds`は、本人が口座を持つかを確かめる評価軸とする。
 */
export interface SettingsRestoreLookup {
  evaluationCriterionIds: readonly string[];
  pointPackageIds: readonly string[];
  exchangeRatePairs: readonly ExchangeRatePair[];
  pointAccountEvaluationCriterionIds: readonly string[];
}

/**
 * 設定復元の計画で使う評価軸。
 * `isMember`は、本人が対象の管理者として登録されているか（`appAdmin`のロールを含めない）を表す。
 */
export interface RestorableEvaluationCriterion extends ManagedEvaluationCriterion {
  isMember: boolean;
}

/**
 * 設定復元の計画で使うパッケージ。
 * `isMember`は、本人が対象の管理者として登録されているか（`appAdmin`のロールを含めない）を表す。
 */
export interface RestorablePointPackage extends ManagedPointPackage {
  isMember: boolean;
}

/**
 * 設定復元の計画で読む、ファイルで使うIDの対象と本人の設定。
 * 存在しない評価軸・パッケージ・交換倍率は含めない。
 */
export interface SettingsRestoreCatalog {
  evaluationCriteria: Map<string, RestorableEvaluationCriterion>;
  pointPackages: Map<string, RestorablePointPackage>;
  exchangeRates: ExchangeRate[];
  autoDistributionSetting: AutoDistributionSettingVersion | null;
  pointAccountEvaluationCriterionIds: Set<string>;
}

/**
 * 設定復元で1つの原子処理に確定する変更の1件。
 * `*_VERIFY`は、内容を変えない対象の`version`だけを照らす。
 * 本人の設定（プロフィール・自動分配）は競合を検査しない。
 */
export type SettingsRestoreChange =
  | { type: "EVALUATION_CRITERION_CREATE"; criterion: NewEvaluationCriterion }
  | { type: "EVALUATION_CRITERION_UPDATE"; update: EvaluationCriterionUpdate }
  | { type: "EVALUATION_CRITERION_VERIFY"; id: string; expectedVersion: number }
  | { type: "POINT_PACKAGE_CREATE"; pointPackage: NewPointPackage }
  | { type: "POINT_PACKAGE_UPDATE"; update: PointPackageUpdate }
  | { type: "POINT_PACKAGE_VERIFY"; id: string; expectedVersion: number }
  | {
      type: "EXCHANGE_RATE_SAVE";
      change: Extract<ExchangeRateChange, { operation: "SAVE" }>;
      now: number;
    }
  | { type: "EXCHANGE_RATE_VERIFY"; pair: ExchangeRatePair; expectedVersion: number }
  | { type: "PROFILE"; userId: string; update: ProfileSettingsUpdate }
  | {
      type: "AUTO_DISTRIBUTION_VERSION";
      userId: string;
      settings: AutoDistributionSettings;
      effectiveAt: number;
    }
  | { type: "AUTO_DISTRIBUTION_REORDER"; versionId: string; pointPackageIds: string[] };

/**
 * 設定復元の読み出しと確定の保存先。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
export interface SettingsRestoreRepository {
  /**
   * 指定したIDの評価軸・パッケージ（最新の構成）・交換倍率と、本人の最新の自動分配設定・口座を、1回の読み出しで返す。
   * 評価軸・パッケージは、本人の管理権限と管理者所属を持つ。
   */
  loadCatalog(actorId: string, lookup: SettingsRestoreLookup): Promise<SettingsRestoreCatalog>;

  /**
   * 変更を並べた順に、冪等性の結果とともに1つの原子処理で確定する。
   * 照らした`version`が違う、または参照先がなくなっていれば何も保存せずに`false`を返す。
   * 作成する対象は、参照する変更より前に並べる。
   */
  apply(changes: readonly SettingsRestoreChange[], result: IdempotencyResult): Promise<boolean>;
}
