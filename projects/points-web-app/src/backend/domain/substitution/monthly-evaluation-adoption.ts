import type { MonthlyEvaluationMode } from "../monthly-evaluation-settings/monthly-evaluation-setting";

/**
 * 1つの付与先の評価軸・評価対象月の、月別設定のバージョンのうち、採用の判定に使う列。
 * 同じ月のバージョンは、適用開始時刻（Unixミリ秒）が一意とする。
 */
export interface MonthlyEvaluationVersionTiming {
  evaluationMode: MonthlyEvaluationMode;
  effectiveAt: number;
}

/**
 * ある時点で適用する月別設定のバージョンを返す。
 * その時点までに適用を始めた最新のバージョンとし、なければ`null`を返す。
 * 訂正の契機では、契機の基準時刻（そのバージョンの適用開始時刻）を時点にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ./monthly-evaluation-adoption.test.ts
 */
export function appliedVersionAt<Version extends MonthlyEvaluationVersionTiming>(
  versions: readonly Version[],
  at: number,
): Version | null {
  let applied: Version | null = null;
  for (const version of versions) {
    if (
      version.effectiveAt <= at &&
      (applied === null || version.effectiveAt > applied.effectiveAt)
    ) {
      applied = version;
    }
  }
  return applied;
}

/**
 * ある時点で適用する評価方式を返す。
 * 月別設定のバージョンがない月は、直接評価とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 */
export function appliedModeAt(
  versions: readonly MonthlyEvaluationVersionTiming[],
  at: number,
): MonthlyEvaluationMode {
  return appliedVersionAt(versions, at)?.evaluationMode ?? "DIRECT";
}

/**
 * 直接評価を、ある時点で採用中とするかを判定する。
 * 登録日時以後、その時点までに適用を始めた代用評価のバージョンがあれば採用しない。
 * 直接評価へ戻した後も、代用評価へ切り替える前に登録した直接評価は採用しない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ./monthly-evaluation-adoption.test.ts
 */
export function isDirectEvaluationAdopted(
  createdAt: number,
  versions: readonly MonthlyEvaluationVersionTiming[],
  at: number,
): boolean {
  return !versions.some(
    ({ evaluationMode, effectiveAt }) =>
      evaluationMode === "SUBSTITUTION" && createdAt <= effectiveAt && effectiveAt <= at,
  );
}
