import { cn } from "@heroui/react";
import type { ReactNode } from "react";

/**
 * 読むだけの表。狭い画面では、表の中だけを横に動かす。
 * @example
 * <DataTable label="入札履歴" columns={[{ label: "入札者" }, { label: "数量", isNumber: true }]}
 *   rows={[{ key: "1", cells: ["青葉", "2"] }]} />
 */
export function DataTable({
  label,
  columns,
  rows,
}: {
  label: string;
  /** 数の列は、桁をそろえて右に寄せる。 */
  columns: { label: string; isNumber?: boolean }[];
  /** `isMuted`の行は、対象から外れていることを淡い色で示す。 */
  rows: { key: string; cells: ReactNode[]; isMuted?: boolean }[];
}) {
  const alignment = columns.map(({ isNumber }) =>
    isNumber ? "text-right tabular-nums whitespace-nowrap" : "",
  );
  return (
    <div className="bg-surface-secondary overflow-x-auto rounded-3xl">
      <table aria-label={label} className="w-full text-left">
        <thead className="text-muted text-[13px]">
          <tr>
            {columns.map((column, index) => (
              <th
                className={cn(
                  "px-4 py-2.5 font-medium whitespace-nowrap max-wide:px-3",
                  alignment[index],
                )}
                key={index}
                scope="col"
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-separator border-separator divide-y border-t">
          {rows.map(({ key, cells, isMuted }) => (
            <tr className={cn(isMuted && "text-muted")} key={key}>
              {cells.map((cell, index) => (
                <td className={cn("px-4 py-2.5 max-wide:px-3", alignment[index])} key={index}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
