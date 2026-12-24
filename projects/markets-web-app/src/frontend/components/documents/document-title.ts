import { useEffect } from "react";

import { useMessages } from "../../i18n/language.ts";
import { layoutMessages } from "../../i18n/messages/layout-messages.ts";

/** 静的生成するページ。 */
export type DocumentName = "terms" | "privacy" | "help" | "docs" | "licenses";

/**
 * ページごとのタイトルと説明。
 * URLを共有したときにも使うため、静的生成のHTMLに日本語で入れる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#画面静的ファイルビルド
 */
export function createDocumentHead(name: DocumentName, description: string) {
  const title = toTitle(layoutMessages.ja[name]);
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
    ],
  };
}

/** タブのタイトルを、表示言語に合わせる。 */
export function useDocumentTitle(name: DocumentName) {
  const title = toTitle(useMessages(layoutMessages)[name]);
  useEffect(() => {
    document.title = title;
  }, [title]);
}

// --------------------------------------------------

function toTitle(heading: string): string {
  return `${heading} | Freeism Markets`;
}
