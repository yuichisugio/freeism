import { Box } from "lucide-react";
import type { CSSProperties } from "react";

/**
 * 印の大きさごとの見た目。
 */
const MARK_SIZE_CLASS = {
  sm: "size-5.5 text-[11px]",
  md: "size-7 text-[13px]",
  lg: "size-11 text-lg",
};

/**
 * 印の種類ごとの見た目。
 * 色分けは評価軸と利用者だけに使い、パッケージは1色で示す。
 */
const MARK_TYPE_CLASS = {
  criterion: "rounded-3xl bg-mark text-mark-foreground",
  package: "rounded-3xl bg-default text-muted",
  user: "rounded-full bg-mark text-mark-foreground",
};

/**
 * 対象のIDから、印の色相（0〜359度）を決める。
 * 同じ対象は、どの画面でも同じ色で示す。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#画面画面遷移取得データ
 */
export function hueStyleOf(id: string): CSSProperties {
  let hue = 0;
  for (const character of id) hue = (hue * 31 + character.codePointAt(0)!) % 360;
  return { "--hue": hue } as CSSProperties;
}

/**
 * 評価軸・パッケージ・利用者の印。
 * 評価軸は名前の最初の文字を角丸の四角に、利用者は丸に、パッケージはアイコンで示す。
 * 名前は印の隣に文字で示すため、読み上げには含めない。
 */
export function TargetMark({
  type,
  id,
  name,
  size = "md",
}: Readonly<{
  type: "criterion" | "package" | "user";
  id: string;
  name: string;
  size?: keyof typeof MARK_SIZE_CLASS;
}>) {
  return (
    <span
      aria-hidden="true"
      style={type === "package" ? undefined : hueStyleOf(id)}
      className={`grid shrink-0 place-items-center leading-none font-bold ${MARK_TYPE_CLASS[type]} ${MARK_SIZE_CLASS[size]}`}
    >
      {type === "package" ? <Box className="size-3/5" /> : Array.from(name)[0]}
    </span>
  );
}

/**
 * 対象の色だけを示す小さな印。
 * サイドバーの評価軸と、割合の帯の色に対応する行に使う。
 */
export function TargetDot({ id }: Readonly<{ id: string }>) {
  return (
    <span
      aria-hidden="true"
      style={hueStyleOf(id)}
      className="mx-[5.5px] size-2.25 md:mx-1 shrink-0 rounded-[3px] bg-mark-solid"
    />
  );
}
