/**
 * ライブラリの点の式。
 * サイトも読み込むため、データベースとファイルは読まない。
 *
 * @see ../../docs/specification/v0.3/main.ja.md 「ライブラリの点」
 * @see ./score.test.ts
 */
import { degree, trimError } from "../calc-contrib/common/score.ts";
import config from "./config.json" with { type: "json" };

/**
 * パッケージごとの月のダウンロード数と基準値、スター数から、点と内訳を返す。
 * 使われ方は、ダウンロード数を基準値で割ったものの合計。
 */
export function libraryScore({
  packages,
  stars,
}: {
  packages: { downloads: number; baseline: number }[];
  stars: number;
}): { usage: number; downloadPoints: number; starPoints: number; points: number } {
  const usage = trimError(
    packages.reduce((total, { downloads, baseline }) => total + downloads / baseline, 0),
  );
  // 使われ方は基準値で割ってあるため、1で点が半分になる。
  const downloadPoints = config.downloads.max * degree(usage, 1);
  const starPoints = config.stars.max * degree(stars, config.stars.half);
  return { usage, downloadPoints, starPoints, points: trimError(downloadPoints + starPoints) };
}
