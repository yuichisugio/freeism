/**
 * ライブラリの点の式。
 * サイトも読み込むため、データベースとファイルは読まない。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「ライブラリの点」
 * @see ./score.test.ts
 */
import config from "./config.json" with { type: "json" };

/** 足し算の誤差を、小数第6位で丸めて落とす。 */
const trimError = (value: number) => Math.round(value * 1e6) / 1e6;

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
  const downloadPoints = (config.downloads.max * usage) / (usage + 1);
  const starPoints = (config.stars.max * stars) / (stars + config.stars.half);
  return { usage, downloadPoints, starPoints, points: trimError(downloadPoints + starPoints) };
}
