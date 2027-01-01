/**
 * すべての評価で共通の、点の式。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「計算式」
 * @see ./score.test.ts
 */

/**
 * 数で測る貢献の度合いを、0以上1未満で返す。
 * halfは、度合いが半分になる数（基準値）。
 */
export function degree(count: number, half: number): number {
  return count > 0 ? count / (count + half) : 0;
}

/**
 * 点の足し算の誤差を、小数第6位で丸めて落とす。
 * 順位の比較と、四捨五入の前に使う。
 */
export function trimError(points: number): number {
  return Math.round(points * 1e6) / 1e6;
}
