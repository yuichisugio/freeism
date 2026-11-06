import type { PointsErrorCode } from "../../shared/contracts/problem-details";
import { en } from "./en";
import { ja } from "./ja";
import { useLanguage } from "./language";
import type { Language } from "./language";

/**
 * 画面の項目名・操作・案内の辞書の型。
 * 日英の辞書へ`satisfies`で付け、キーの不足や余分を型検査で見つける。
 * エラーコードの説明は、`shared/contracts`のエラーコードをキーとし、訳の漏れも型検査で見つける。
 * 空の文言と、日英で置き換える値の名前の食い違いは型で見つけられないため、`messages.test.ts`で確かめる。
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
  /** Points独自APIのエラーコードごとの説明。 */
  errorCodes: Record<PointsErrorCode, string>;
  /** 失敗の表示。`{名前}`は`formatMessage()`で値に置き換える。 */
  problem: {
    /** エラーコードを持たない、`{status}`の状態コードの失敗の応答。 */
    unknown: string;
    /** 応答を受け取れなかった通信の失敗。 */
    network: string;
    /** `{seconds}`秒待ってからの再試行の案内。 */
    retryAfter: string;
    /** `{requestId}`の通信ID。 */
    requestId: string;
    /** 入力エラーの位置。`{row}`はCSVの行番号、`{field}`は項目名。 */
    rowAndField: string;
    row: string;
  };
  loadState: {
    loading: string;
    reload: string;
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

/**
 * 文言の`{名前}`を、同じ名前の値に置き換える。
 * @see ./messages.test.ts
 */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replaceAll(/\{(\w+)\}/g, (placeholder, name: string) =>
    name in values ? String(values[name]) : placeholder,
  );
}
