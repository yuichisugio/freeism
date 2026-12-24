import { Button } from "@heroui/react";
import type { ReactNode, RefObject } from "react";

/**
 * 件を足して外せる入力欄（`useFieldArray`）の一覧。
 * 中には`Item`だけを並べる。
 * @see ./use-list-focus.ts
 */
export function ItemList({
  listRef,
  children,
}: Readonly<{ listRef: RefObject<HTMLOListElement | null>; children: ReactNode }>) {
  return (
    <ol
      ref={listRef}
      className="divide-y divide-separator rounded-3xl border border-border bg-surface"
    >
      {children}
    </ol>
  );
}

/**
 * 入力欄の一覧の1件。
 * 件を外せる場合は、入力欄の後の右端に外すボタンを置く。
 */
export function Item({
  removeLabel,
  onRemove,
  children,
}: Readonly<{ removeLabel: string; onRemove?: () => void; children: ReactNode }>) {
  return (
    <li className="flex flex-col gap-4 p-4.5">
      {children}
      {onRemove !== undefined && (
        <div className="flex justify-end">
          <Button size="sm" variant="ghost" className="text-danger" onPress={onRemove}>
            {removeLabel}
          </Button>
        </div>
      )}
    </li>
  );
}
