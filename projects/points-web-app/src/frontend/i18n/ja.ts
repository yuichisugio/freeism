import type { Messages } from "./messages";

/**
 * 日本語の辞書。
 * @see ./messages.ts
 */
export const ja = {
  format: {
    approximately: "約",
  },
  notFound: {
    title: "ページが見つかりません",
    description: "URLが正しいか確かめてください。",
    backToHome: "ホームへ戻る",
  },
  staticPages: {
    terms: "利用規約",
    privacy: "プライバシーポリシー",
    docs: "ドキュメント",
    docsConcept: "無料主義とPoints",
    docsUsage: "使い方",
    docsApi: "API",
    licenses: "OSSライセンス",
  },
} satisfies Messages;
