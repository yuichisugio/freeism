/**
 * 数値と日付の表示。
 * ページ（ビルド時）と、個人の結果（ブラウザ）の両方で使う。
 */

const twoDecimals = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const twoDigits = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 2 });
const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumSignificantDigits: 3 });

/**
 * 点を小数2桁にする。
 * 0.01未満の点は、0に見えないように有効数字2桁にする。
 */
export const formatPoints = (points: number) =>
  (points > 0 && points < 0.01 ? twoDigits : twoDecimals).format(points);

/** 件数と活動量を、3桁ごとに区切る。 */
export const formatCount = (value: number) => count.format(value);

/** 0から1の割合を、百分率にする。 */
export const formatPercent = (ratio: number) => percent.format(ratio);

/** ISO 8601の日時を日付だけにする。 */
export const formatDate = (date: string | null) => date?.slice(0, 10) ?? "–";
