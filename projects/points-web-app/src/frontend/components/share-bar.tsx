import { hueStyleOf } from "./target-mark";

/**
 * 全体に占める割合の帯。
 * 割合は隣の一覧に文字で示すため、読み上げには含めない。
 */
export function ShareBar({
  items,
}: Readonly<{ items: readonly { id: string; weight: number }[] }>) {
  return (
    <div aria-hidden="true" className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
      {items.map(({ id, weight }) => (
        <span
          key={id}
          style={{ ...hueStyleOf(id), flexGrow: weight }}
          className="min-w-0.75 basis-0 bg-mark-solid"
        />
      ))}
    </div>
  );
}
