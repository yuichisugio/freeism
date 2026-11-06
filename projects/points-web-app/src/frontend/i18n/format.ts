import BigNumber from "bignumber.js";

import type { Language } from "./language";
import { MESSAGES } from "./messages";

/**
 * 日時の表示形式。
 * 表示言語によらず`ja-JP`へ固定し、UTCの年・月・日・時・分を24時間制で表示してUTCと明記する。
 * `dateStyle`は`timeZoneName`と同時に指定できないため、項目ごとに指定する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#csvファイル日時
 */
const DATE_TIME_FORMAT = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "UTC",
  timeZoneName: "short",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/**
 * 百分率の表示形式。
 * 数値の書式は表示言語によらず`en-US`へ固定し、小数4桁まで四捨五入する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#パッケージのプロフィール画面
 */
const PERCENT_FRACTION_DIGITS = 4;
const PERCENT_FORMAT = new Intl.NumberFormat("en-US", {
  style: "percent",
  maximumFractionDigits: PERCENT_FRACTION_DIGITS,
});

/**
 * APIが返すISO 8601の日時を、UTCで表示する形にする。
 * @see ./format.test.ts
 */
export function formatDateTime(isoDateTime: string): string {
  return DATE_TIME_FORMAT.format(new Date(isoDateTime));
}

/**
 * 全体に対する割合を、百分率で表示する形にする。
 * 分子・分母は十進数文字列で受け取り、小数4桁で割り切れない場合は表示言語の「約」を付ける。
 * @see ./format.test.ts
 */
export function formatPercent(numerator: string, denominator: string, language: Language): string {
  const ratio = new BigNumber(numerator).div(denominator);
  const percentText = PERCENT_FORMAT.format(ratio.toFixed() as Intl.StringNumericLiteral);
  const isRounded = !ratio.shiftedBy(2 + PERCENT_FRACTION_DIGITS).isInteger();
  return isRounded ? `${MESSAGES[language].format.approximately}${percentText}` : percentText;
}
