/**
 * サービスの利用者数の推定と、点の式。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「サービスの点」
 * @see ./score.test.ts
 */
import config from "./config.json" with { type: "json" };

/** 利用者数から、点を返す。足し算の誤差は、小数第6位で丸めて落とす。 */
export function servicePoints(users: number): number {
  const { max, half } = config.points;
  return Math.round(((max * users) / (users + half)) * 1e6) / 1e6;
}

/**
 * 順位の幅ごとに、幅の中のすべての順位の推定利用者数を平均する。
 * 同じ幅の中では、どのサービスがどの順位かが分からないため。
 */
export function estimateUsers(spans: { from: number; to: number }[]): number[] {
  const { top, exponent } = config.estimate;
  return spans.map(({ from, to }) => {
    let total = 0;
    for (let rank = from; rank <= to; rank++) total += top * rank ** -exponent;
    return Math.round(total / (to - from + 1));
  });
}
