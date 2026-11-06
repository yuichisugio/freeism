import { en } from "./en";
import { ja } from "./ja";
import { useLanguage } from "./language";
import type { Language } from "./language";

/**
 * 画面の項目名・操作・案内の辞書の型。
 * 日英の辞書へ`satisfies`で付け、キーの不足や余分を型検査で見つける。
 * 空の文言は型で見つけられないため、`messages.test.ts`で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 * @see ./messages.test.ts
 */
export interface Messages {
  format: {
    /** 丸めた百分率の前に付ける語。 */
    approximately: string;
  };
  notFound: {
    title: string;
    description: string;
    backToHome: string;
  };
  staticPages: {
    terms: string;
    privacy: string;
    docs: string;
    docsConcept: string;
    docsUsage: string;
    docsApi: string;
    licenses: string;
  };
}

/**
 * 表示言語ごとの辞書。
 */
export const MESSAGES: Record<Language, Messages> = { ja, en };

/**
 * 選択中の表示言語の辞書を返す。
 * 言語を切り替えると、使っている画面を描画し直す。
 */
export function useMessages(): Messages {
  return MESSAGES[useLanguage()];
}
