/**
 * 交換倍率の状態。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const EXCHANGE_RATE_STATUSES = ["ACTIVE", "DISABLED"] as const;

export type ExchangeRateStatus = (typeof EXCHANGE_RATE_STATUSES)[number];
