import type { Language } from "../i18n/language";

/**
 * 最終更新日を表示する文書。
 */
export type DocumentName =
  | "terms"
  | "privacy"
  | "docsIndex"
  | "docsConcept"
  | "docsUsage"
  | "docsApi";

/**
 * 文書ごとの最終更新日（UTCの`YYYY-MM-DD`）。
 * 日英の本文を更新したら、同じ変更で書き換える。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#文書の更新と公開
 */
export const DOCUMENT_LAST_UPDATED: Record<DocumentName, string> = {
  terms: "2026-11-07",
  privacy: "2026-11-07",
  docsIndex: "2026-12-24",
  docsConcept: "2026-11-07",
  docsUsage: "2026-12-24",
  docsApi: "2026-11-07",
};

/**
 * 1つの文書の日英のMarkdown。
 */
export type LocalizedMarkdown = Record<Language, string>;
