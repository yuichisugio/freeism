import type { ReactNode } from "react";

/**
 * 本文の要素のID。
 * キーボードでヘッダーを飛ばして本文へ移るリンクの移動先とする。
 */
export const MAIN_CONTENT_ID = "main-content";

/**
 * 1つの画面の本文の枠と見出し。
 * スマートフォンの幅では1列で表示する。
 * 本文へ移るリンクからフォーカスを受けられるよう、`tabIndex={-1}`とする。
 */
export function PageLayout({ title, children }: Readonly<{ title: string; children?: ReactNode }>) {
  return (
    <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-3xl p-4 outline-none">
      <h1 className="text-2xl font-bold">{title}</h1>
      {children}
    </main>
  );
}
