import type BigNumber from "bignumber.js";

import { formatAmount } from "../money/amount";
import { gcd } from "../point-packages/point-package";
import { toRfc3339 } from "../time/rfc3339";

/**
 * 自動分配で配る量の決め方。
 * `PERCENT`は百分率、`FIXED_AMOUNT`は固定額とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const DISTRIBUTION_BASES = ["PERCENT", "FIXED_AMOUNT"] as const;

export type DistributionBasis = (typeof DISTRIBUTION_BASES)[number];

/**
 * 1つの設定に登録できる公式パッケージの最大件数。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの設定自動分配
 */
export const AUTO_DISTRIBUTION_TARGET_LIMIT = 100;

/**
 * 登録した公式パッケージと配分割合。
 * `weight`は正の安全整数とする。
 */
export interface AutoDistributionTarget {
  pointPackageId: string;
  weight: number;
}

/**
 * 本人の自動分配の設定。
 * 登録は表示順に並べる。
 * `distributionValue`は、`PERCENT`では百分率、`FIXED_AMOUNT`では固定額とし、`distributionBasis`と組で持つ。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#put-apiv1meauto-distribution-setting
 */
export interface AutoDistributionSettings {
  enabled: boolean;
  distributionBasis: DistributionBasis | null;
  distributionValue: BigNumber | null;
  targets: AutoDistributionTarget[];
}

/**
 * 保存済みの設定のバージョン。
 * 時刻はUnixミリ秒とする。
 */
export interface AutoDistributionSettingVersion extends AutoDistributionSettings {
  id: string;
  effectiveAt: number;
}

/**
 * 登録の配分割合を、全登録の最大公約数で割る。
 * 登録が0件なら、そのまま返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#put-apiv1meauto-distribution-setting
 */
export function normalizeTargetWeights(
  targets: readonly AutoDistributionTarget[],
): AutoDistributionTarget[] {
  const divisor = targets.reduce((value, { weight }) => gcd(value, BigInt(weight)), 0n);
  return targets.map((target) => ({ ...target, weight: Number(BigInt(target.weight) / divisor) }));
}

/**
 * 2つの設定の計算条件（有効・無効、決め方、値、登録したパッケージと配分割合）が同じかを判定する。
 * 表示順は計算に使わないため、比べない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの設定自動分配
 */
export function hasSameCalculation(
  current: AutoDistributionSettings,
  next: AutoDistributionSettings,
): boolean {
  const sameValue =
    current.distributionValue === null || next.distributionValue === null
      ? current.distributionValue === next.distributionValue
      : current.distributionValue.isEqualTo(next.distributionValue);
  if (
    current.enabled !== next.enabled ||
    current.distributionBasis !== next.distributionBasis ||
    !sameValue ||
    current.targets.length !== next.targets.length
  ) {
    return false;
  }
  const weights = new Map(current.targets.map((target) => [target.pointPackageId, target.weight]));
  return next.targets.every((target) => weights.get(target.pointPackageId) === target.weight);
}

/**
 * 同じ登録の設定で、表示順も同じかを判定する。
 */
export function hasSameOrder(
  current: readonly AutoDistributionTarget[],
  next: readonly AutoDistributionTarget[],
): boolean {
  return next.every((target, index) => target.pointPackageId === current[index]?.pointPackageId);
}

/**
 * 自動分配の設定の表示。
 * 設定の保存の応答と、プロフィールの公式パッケージの区画で使う。
 * 設定がまだない項目は`null`とし、日時はRFC 3339の文字列とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#put-apiv1meauto-distribution-setting
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#利用者のプロフィール取得api
 */
export interface AutoDistributionSettingView {
  enabled: boolean | null;
  distributionBasis: DistributionBasis | null;
  distributionValue: string | null;
  targets: { pointPackageId: string; weight: number }[];
  effectiveAt: string | null;
}

/**
 * 設定のバージョンを表示の形にする。
 * 設定がなければ、自動分配の項目を`null`、登録を空にする。
 */
export function describeAutoDistributionSetting(
  setting: AutoDistributionSettingVersion | null,
): AutoDistributionSettingView {
  if (setting === null) {
    return {
      enabled: null,
      distributionBasis: null,
      distributionValue: null,
      targets: [],
      effectiveAt: null,
    };
  }
  return {
    enabled: setting.enabled,
    distributionBasis: setting.distributionBasis,
    distributionValue:
      setting.distributionValue === null ? null : formatAmount(setting.distributionValue),
    targets: setting.targets.map(({ pointPackageId, weight }) => ({ pointPackageId, weight })),
    effectiveAt: toRfc3339(setting.effectiveAt),
  };
}
