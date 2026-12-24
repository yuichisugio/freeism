import { cn } from "@heroui/react";

import { formatNumber } from "../i18n/format.ts";

const AMOUNT_SIZES = {
  md: "block text-[22px] leading-tight font-semibold tracking-[-0.02em]",
  lg: "block text-[34px] leading-tight font-semibold tracking-[-0.02em]",
};

/** ポイントの金額。十進数文字列のまま受け取り、桁の多い値も正確に表示する。 */
export function Amount({
  value,
  size,
}: {
  value: string;
  /** カードや詳細で目立たせる大きさ。省くと、周りの文字と同じ大きさにする。 */
  size?: keyof typeof AMOUNT_SIZES;
}) {
  return (
    <span className={cn("tabular-nums wrap-anywhere", size && AMOUNT_SIZES[size])}>
      {formatNumber(value)}
    </span>
  );
}
