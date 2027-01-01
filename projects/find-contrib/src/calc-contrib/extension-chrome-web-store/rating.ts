/**
 * 拡張機能の点に掛ける、評価の割合。
 * データベースを読まず、サイトの計算を試すところでも使う。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「計算式」
 * @see ./evaluate.test.ts
 */
import config from "./config.json" with { type: "json" };

/**
 * 星の平均を、0から1の割合にする。
 * 評価が少ないうちは、決めた星の数に近い値にする。
 */
export function ratingRatio(average: number, count: number): number {
  const { rating, ratingCount } = config.extension;
  return (average * count + rating * ratingCount) / (count + ratingCount) / 5;
}
