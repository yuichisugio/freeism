import type BigNumber from "bignumber.js";

/**
 * 交換倍率の状態。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const EXCHANGE_RATE_STATUSES = ["ACTIVE", "DISABLED"] as const;

export type ExchangeRateStatus = (typeof EXCHANGE_RATE_STATUSES)[number];

/**
 * 交換の方向。
 */
export interface ExchangeRatePair {
  sourceEvaluationCriterionId: string;
  targetEvaluationCriterionId: string;
}

/**
 * 方向を、`Map`の鍵の文字列にする。
 * IDは`|`を含まない。
 */
export function pairKeyOf(pair: ExchangeRatePair): string {
  return `${pair.sourceEvaluationCriterionId}|${pair.targetEvaluationCriterionId}`;
}

/**
 * 保存済みの、ある方向の交換倍率。
 */
export interface ExchangeRate extends ExchangeRatePair {
  multiplier: BigNumber;
  status: ExchangeRateStatus;
  version: number;
}

/**
 * ある方向の交換倍率の変更。
 * `expectedVersion`は、`SAVE`の新規作成では`null`、既存の設定の更新と削除では現在の`version`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#patch-apiv1exchange-rates
 */
export type ExchangeRateChange = ExchangeRatePair &
  (
    | {
        operation: "SAVE";
        multiplier: BigNumber;
        status: ExchangeRateStatus;
        expectedVersion: number | null;
      }
    | { operation: "DELETE"; expectedVersion: number }
  );

/**
 * 交換倍率の一覧で絞り込む、指定した軸の側。
 * `SOURCE`は指定した軸を交換元とする設定、`TARGET`は交換先とする設定とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidexchange-rates
 */
export type ExchangeRateDirection = "SOURCE" | "TARGET";

/**
 * 交換できない理由。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1evaluation-criteriaevaluationcriterionidexchange-rates
 */
export type ExchangeUnavailableReason =
  | "RATE_DISABLED"
  | "SOURCE_EXCHANGE_DISABLED"
  | "TARGET_EXCHANGE_DISABLED";

/**
 * 交換倍率の状態と両軸の交換の許可から、交換できない理由を求める。
 * 交換できる場合は空の配列を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 */
export function findExchangeUnavailableReasons({
  status,
  sourceExchangeEnabled,
  targetExchangeEnabled,
}: {
  status: ExchangeRateStatus;
  sourceExchangeEnabled: boolean;
  targetExchangeEnabled: boolean;
}): ExchangeUnavailableReason[] {
  const reasons: ExchangeUnavailableReason[] = [];
  if (status === "DISABLED") reasons.push("RATE_DISABLED");
  if (!sourceExchangeEnabled) reasons.push("SOURCE_EXCHANGE_DISABLED");
  if (!targetExchangeEnabled) reasons.push("TARGET_EXCHANGE_DISABLED");
  return reasons;
}
