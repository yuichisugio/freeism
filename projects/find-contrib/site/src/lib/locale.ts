/** サイトの言語。 */
export type Locale = "ja" | "en";

/** 日本語と英語の組。 */
export type Text = Record<Locale, string>;

/** 日英の2つの文から、表示する言語の方を選ぶ関数を作る。 */
export const speaker =
  (locale: Locale) =>
  (ja: string, en: string): string =>
    locale === "en" ? en : ja;
