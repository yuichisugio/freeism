/**
 * 星の平均を、小数第2位を四捨五入して小数第1位まで求める。
 * 評価がなければ`null`を返す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#プロフィール
 */
export function calculateAverageRating({
  totalRating,
  reviewCount,
}: {
  totalRating: number;
  reviewCount: number;
}): number | null {
  return reviewCount === 0 ? null : Math.round((totalRating * 10) / reviewCount) / 10;
}
