/**
 * 数値と日付の表示。
 * ページ（ビルド時）と、ブラウザの両方で使う。
 */
import { speaker, type Locale } from "./locale.ts";

const twoDecimals = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const twoDigits = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 2 });
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });

/**
 * 数を3桁ごとに区切り、小数2桁までにする。
 * 0.01より0に近い数は、0に見えないように有効数字2桁にする。
 */
export const formatNumber = (value: number) =>
  (value !== 0 && Math.abs(value) < 0.01 ? twoDigits : twoDecimals).format(value);

/** 0から1の割合を、百分率にする。 */
export const formatPercent = (ratio: number) => percent.format(ratio);

/** 画面に出す点の細かさに丸める。 */
export function roundPoints(points: number): number {
  const size = Math.abs(points);
  if (size > 100) return Math.round(points);
  return size < 0.01 ? Number(points.toPrecision(2)) : Math.round(points * 100) / 100;
}

/** 点に、言語に合う単位を付ける。 */
export const formatPoints = (points: number, locale: Locale) =>
  speaker(locale)(`${formatNumber(points)}点`, `${formatNumber(points)} pts`);

/** YYYY-MM-DDの日付を、言語に合う形にする。 */
export const formatDate = (date: string, locale: Locale) =>
  new Intl.DateTimeFormat(locale, { dateStyle: locale === "ja" ? "long" : "medium", timeZone: "UTC" }).format(
    new Date(date),
  );
