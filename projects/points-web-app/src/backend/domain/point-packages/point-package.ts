/**
 * 公式パッケージの利用状態。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const POINT_PACKAGE_STATUSES = ["ACTIVE", "INACTIVE"] as const;

export type PointPackageStatus = (typeof POINT_PACKAGE_STATUSES)[number];

/**
 * パッケージの直接の構成要素の種類。
 * 評価軸は`AXIS`、子パッケージは`PACKAGE`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const POINT_PACKAGE_COMPONENT_TYPES = ["AXIS", "PACKAGE"] as const;

export type PointPackageComponentType = (typeof POINT_PACKAGE_COMPONENT_TYPES)[number];
