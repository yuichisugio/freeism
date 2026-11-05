import type { IdempotencyOperation } from "../idempotency/idempotency-result";

/**
 * 過去の結果を訂正する契機の種類。
 * `MONTHLY_EVALUATION_SETTING`は、月別評価方式の設定の確定・再計算とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
export const CORRECTION_TRIGGER_KINDS = ["MONTHLY_EVALUATION_SETTING"] as const;

export type CorrectionTriggerKind = (typeof CORRECTION_TRIGGER_KINDS)[number];

/**
 * 確定で訂正の契機を作る、`Idempotency-Key`を要求する操作。
 * これらの操作の結果は、続きを進めるときに結果の契機も進める。
 */
export const CORRECTION_TRIGGER_OPERATIONS: ReadonlySet<IdempotencyOperation> = new Set([
  "MONTHLY_EVALUATION_SETTING_COMMIT",
]);

/**
 * 元取引が計算元に使った軸の使い方。
 * `WEIGHT`は分配の重みに使った軸、`SUBSTITUTION_SOURCE`は代用評価の代用元の軸とする。
 */
export const ORIGIN_AXIS_KINDS = ["WEIGHT", "SUBSTITUTION_SOURCE"] as const;

export type OriginAxisKind = (typeof ORIGIN_AXIS_KINDS)[number];
