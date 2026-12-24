import { cn } from "@heroui/react";
import type { ReactNode } from "react";

/** 画面の見出し。右端に、画面全体の操作を置く。 */
export function PageHeading({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-center gap-x-2.5 gap-y-2">
      <h1 className="mr-auto">{children}</h1>
      {action}
    </div>
  );
}

/** 見出しの付いた節。右端に、節の操作を置く。 */
export function Section({
  title,
  action,
  children,
}: {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="mb-2.5 flex min-h-9 flex-wrap items-center gap-x-2.5 gap-y-2">
        <h2 className="mr-auto">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** 内容を載せるカード。 */
export function Panel({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("bg-surface-secondary grid gap-4 rounded-3xl p-4.5", className)}>
      {children}
    </div>
  );
}

/** 項目と値を1行ずつ並べるカード。確認の内容や、詳細の項目に使う。 */
export function SummaryList({ items }: { items: { term: ReactNode; detail: ReactNode }[] }) {
  return (
    <dl className="bg-surface-secondary divide-separator divide-y rounded-3xl">
      {items.map(({ term, detail }, index) => (
        <div className="flex justify-between gap-4 px-4 py-2.5" key={index}>
          <dt className="text-muted max-w-3/5 shrink-0 wrap-anywhere">{term}</dt>
          <dd className="min-w-0 text-right font-semibold wrap-anywhere">{detail}</dd>
        </div>
      ))}
    </dl>
  );
}

/** 手続きの画面の本文。中央に寄せて、見出し・説明・操作を縦に並べる。 */
export function CenteredPage({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto mt-6 grid max-w-105 gap-4.5">
      <div className="grid justify-items-center gap-2 text-center">
        <h1>{title}</h1>
        {description && <p className="text-muted">{description}</p>}
      </div>
      {children}
    </div>
  );
}
