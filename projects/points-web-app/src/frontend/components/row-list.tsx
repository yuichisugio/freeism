import type { ReactNode } from "react";

/**
 * 一覧・スイッチの並びに共通の、枠と区切り線。
 */
const FRAME_CLASS = "divide-y divide-separator rounded-3xl border border-border bg-surface";

/**
 * 枠で囲んだ一覧。
 * 中には`Row`を並べる。
 */
export function RowList({ label, children }: Readonly<{ label?: string; children: ReactNode }>) {
  return (
    <ul aria-label={label} className={FRAME_CLASS}>
      {children}
    </ul>
  );
}

/**
 * 一覧の1行。
 * 左から、印・題（`children`）と補足・右端の値や操作の順に並べる。
 * 狭い幅では、右端の操作を次の行へ折り返す。
 */
export function Row({
  mark,
  detail,
  end,
  children,
}: Readonly<{ mark?: ReactNode; detail?: ReactNode; end?: ReactNode; children: ReactNode }>) {
  return (
    <li className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.25">
      {mark}
      <div className="min-w-0 flex-1 basis-2/5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">{children}</div>
        {detail !== undefined && <div className="text-[13px] text-muted">{detail}</div>}
      </div>
      {end !== undefined && <div className="ml-auto flex flex-wrap items-center gap-2">{end}</div>}
    </li>
  );
}

/**
 * 枠で囲んだスイッチの並び。
 * 中には`SwitchFormField`を並べる。
 */
export function SwitchList({ children }: Readonly<{ children: ReactNode }>) {
  return <div className={`${FRAME_CLASS} *:px-4 *:py-2.75`}>{children}</div>;
}

/**
 * 1件もない一覧の案内。
 * 次の操作があれば、文の下に置く。
 */
export function EmptyNotice({
  action,
  children,
}: Readonly<{ action?: ReactNode; children: ReactNode }>) {
  return (
    <div className="grid justify-items-center gap-3 rounded-3xl border border-border bg-surface px-4 py-9 text-center text-muted">
      <p>{children}</p>
      {action}
    </div>
  );
}
