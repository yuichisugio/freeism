import BigNumber from "bignumber.js";

/**
 * 評価軸の利用状態。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const EVALUATION_CRITERION_STATUSES = ["ACTIVE", "INACTIVE"] as const;

export type EvaluationCriterionStatus = (typeof EVALUATION_CRITERION_STATUSES)[number];

/**
 * 評価軸のポイントを配るときの分配方式。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const AUTO_DISTRIBUTION_MODES = ["OWN_SHARE", "ADDITIONAL_ISSUANCE"] as const;

export type AutoDistributionMode = (typeof AUTO_DISTRIBUTION_MODES)[number];

/**
 * 評価軸の管理者を表す、Organizationの`member.role`。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
export const EVALUATION_CRITERION_ADMIN_ROLE = "evaluationCriterionAdmin" as const;

/**
 * 管理者が変更できる、評価軸の設定。
 * 分配方式・最小単位・利用状態は計算条件として、バージョンへも保存する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 */
export interface EvaluationCriterionSettings {
  name: string;
  description: string;
  relatedUrl: string[];
  status: EvaluationCriterionStatus;
  isPublic: boolean;
  transferEnabled: boolean;
  exchangeEnabled: boolean;
  buyNowEnabled: boolean;
  autoDistributionMode: AutoDistributionMode;
  minimumUnit: BigNumber;
}

/**
 * 作成で省いた項目に使う初期値。
 * 停止中・非公開とし、譲渡・交換・即決価格を許可し、本人の取り分から配る方式・最小単位1ポイントとする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#評価軸の作成更新削除
 */
export const DEFAULT_EVALUATION_CRITERION_SETTINGS = {
  relatedUrl: [],
  status: "INACTIVE",
  isPublic: false,
  transferEnabled: true,
  exchangeEnabled: true,
  buyNowEnabled: true,
  autoDistributionMode: "OWN_SHARE",
  minimumUnit: new BigNumber(1),
} as const satisfies Omit<EvaluationCriterionSettings, "name" | "description">;

/**
 * 保存済みの評価軸。
 * 分配方式・最小単位は最新のバージョンの値、`latestEffectiveAt`はそのバージョンの適用開始時刻とする。
 * 時刻はUnixミリ秒とする。
 */
export interface EvaluationCriterion extends EvaluationCriterionSettings {
  id: string;
  organizationId: string;
  version: number;
  updatedByUserId: string;
  statusChangedByUserId: string | null;
  statusChangedAt: number | null;
  createdAt: number;
  updatedAt: number;
  latestEffectiveAt: number;
}

/**
 * 計算条件（分配方式・最小単位・利用状態）が、現在の評価軸から変わるかを判定する。
 * 変わる場合は、新しいバージョンを足す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#設定履歴と子パッケージのバージョン管理
 */
export function changesCalculation(
  current: EvaluationCriterionSettings,
  next: EvaluationCriterionSettings,
): boolean {
  return (
    current.autoDistributionMode !== next.autoDistributionMode ||
    !current.minimumUnit.eq(next.minimumUnit) ||
    current.status !== next.status
  );
}

/**
 * 2つの評価軸の設定が全項目で同じかを判定する。
 * 設定復元で、内容を変えない更新を書き込まずに`version`だけを照らすために使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
export function hasSameEvaluationCriterionSettings(
  current: EvaluationCriterionSettings,
  next: EvaluationCriterionSettings,
): boolean {
  return (
    current.name === next.name &&
    current.description === next.description &&
    current.relatedUrl.length === next.relatedUrl.length &&
    current.relatedUrl.every((url, index) => url === next.relatedUrl[index]) &&
    current.isPublic === next.isPublic &&
    current.transferEnabled === next.transferEnabled &&
    current.exchangeEnabled === next.exchangeEnabled &&
    current.buyNowEnabled === next.buyNowEnabled &&
    !changesCalculation(current, next)
  );
}
