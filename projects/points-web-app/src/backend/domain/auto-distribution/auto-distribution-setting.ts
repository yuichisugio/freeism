/**
 * 自動分配で配る量の決め方。
 * `PERCENT`は百分率、`FIXED_AMOUNT`は固定額とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const DISTRIBUTION_BASES = ["PERCENT", "FIXED_AMOUNT"] as const;

export type DistributionBasis = (typeof DISTRIBUTION_BASES)[number];
