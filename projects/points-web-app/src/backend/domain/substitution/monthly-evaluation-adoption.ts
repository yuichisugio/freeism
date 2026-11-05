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

/**
 * ある時点で、直接評価を採用し始める時刻を返す。
 * その時点までに適用を始めた最後の代用評価のバージョンの適用開始時刻とし、登録日時がこれより後の直接評価だけを採用する。
 * 代用評価のバージョンがなければ`null`とし、全部の直接評価を採用する。
 * `isDirectEvaluationAdopted`と同じ判定を、問い合わせの条件にするために使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ./monthly-evaluation-adoption.test.ts
 */
export function directAdoptionStartOf(
  versions: readonly MonthlyEvaluationVersionTiming[],
  at: number,
): number | null {
  let start: number | null = null;
  for (const { evaluationMode, effectiveAt } of versions) {
    if (
      evaluationMode === "SUBSTITUTION" &&
      effectiveAt <= at &&
      (start === null || effectiveAt > start)
    ) {
      start = effectiveAt;
    }
  }
  return start;
}
