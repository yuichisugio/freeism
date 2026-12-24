import { Fragment, type ReactNode } from "react";

import { useWideContent } from "./wide-screen";

/**
 * 表の列。
 * `isNumber`は数値と操作の列とし、右に寄せる。
 * `isWideOnly`は、狭い幅では置かない列とする。
 */
export interface DataTableColumn {
  label: ReactNode;
  isNumber?: boolean;
  isWideOnly?: boolean;
}

/**
 * 表の行。
 * `cells`は、列と同じ順に並べる。
 * `narrowDetail`は、狭い幅で最初の列に添え、置かない列の内容を補う。
 */
export interface DataTableRow {
  key: string | number;
  cells: readonly ReactNode[];
  narrowDetail?: ReactNode;
}

/**
 * 枠で囲んだ表。
 * 幅に収まらなければ、枠の中で横にスクロールする。
 * `isOneLine`は、CSVの行のように列の多い表とし、セルの中で折り返さない。
 */
export function DataTable({
  label,
  columns,
  rows,
  isOneLine = false,
}: Readonly<{
  label: string;
  columns: readonly DataTableColumn[];
  rows: readonly DataTableRow[];
  isOneLine?: boolean;
}>) {
  const isWide = useWideContent();
  const visibleColumns = columns
    .map((column, index) => ({ ...column, index }))
    .filter((column) => isWide || !column.isWideOnly);
  return (
    <div className="overflow-x-auto rounded-3xl border border-border bg-surface">
      <table
        aria-label={label}
        className={`w-full text-left ${isOneLine ? "whitespace-nowrap" : ""}`}
      >
        <thead>
          <tr>
            {visibleColumns.map((column) => (
              <th
                key={column.index}
                scope="col"
                className={`px-3.5 py-2 text-xs font-medium whitespace-nowrap text-muted ${column.isNumber ? "text-right" : ""}`}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.key}
              className={`border-t border-separator ${!isWide && row.narrowDetail !== undefined ? "align-top" : ""}`}
            >
              {visibleColumns.map((column, position) => (
                <td
                  key={column.index}
                  className={`px-3.5 py-2.25 ${column.isNumber ? "text-right whitespace-nowrap tabular-nums" : ""}`}
                >
                  {row.cells[column.index]}
                  {!isWide && position === 0 && row.narrowDetail}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * 狭い幅で置かない列の内容を、列の名前と並べて示す`narrowDetail`。
 */
export function HiddenCells({
  cells,
}: Readonly<{ cells: readonly { label: string; value: ReactNode }[] }>) {
  return (
    <dl className="mt-1 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-[13px]">
      {cells.map(({ label, value }) => (
        <Fragment key={label}>
          <dt className="text-muted">{label}</dt>
          <dd className="wrap-anywhere">{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
