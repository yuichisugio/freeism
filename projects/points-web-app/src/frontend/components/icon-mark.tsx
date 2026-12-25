import type { ReactNode } from "react";

/**
 * 外部アプリ・接続先のように、固有の色を持たない対象の印。
 * 大きさは`TargetMark`の`md`にそろえ、中にアイコンを1つ置く。
 * 名前は印の隣に文字で示すため、読み上げには含めない。
 */
export function IconMark({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <span
      aria-hidden="true"
      className="grid size-7 shrink-0 place-items-center rounded-3xl bg-default text-muted [&_svg]:size-4"
    >
      {children}
    </span>
  );
}
