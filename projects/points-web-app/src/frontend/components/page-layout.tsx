import type { ReactNode } from "react";

/**
 * 1つの画面の本文の枠と見出し。
 * スマートフォンの幅では1列で表示する。
 */
export function PageLayout({ title, children }: Readonly<{ title: string; children?: ReactNode }>) {
  return (
    <main className="mx-auto max-w-3xl p-4">
      <h1 className="text-2xl font-bold">{title}</h1>
      {children}
    </main>
  );
}
