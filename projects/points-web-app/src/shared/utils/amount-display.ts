import { AMOUNT_FRACTION_DIGITS } from "./amount-text";

/**
 * 画面とバッジで金額を表示する形式。
 * 整数部を3桁ごとのカンマで区切り、小数末尾の不要な0を除き、負のゼロは`0`と表示する。
 * 日本語と英語の表示は同じになるため、`en-US`で整える。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
const AMOUNT_DISPLAY_FORMAT = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: AMOUNT_FRACTION_DIGITS,
  signDisplay: "negative",
});

/**
 * 正規化した金額の十進数文字列を、表示する形にする。
 * 文字列のまま`Intl.NumberFormat`へ渡し、`Number`へ変換せずに全桁を保つ。
 * @see ./amount-display.test.ts
 */
export function formatAmountForDisplay(amount: string): string {
  // 正規化した金額の文字列は、`Intl.NumberFormat`が十進数として読む数値の文字列にあたる。
  return AMOUNT_DISPLAY_FORMAT.format(amount as Intl.StringNumericLiteral);
}
