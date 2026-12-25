import { formatAmountForDisplay } from "../../shared/utils/amount-display";
import { formatDeltaAmount } from "../i18n/format";

/**
 * 金額の表示。
 * 桁の位置をそろえるため、等幅の数字にする。
 */
export function Amount({ value }: Readonly<{ value: string }>) {
  return <span className="tabular-nums">{formatAmountForDisplay(value)}</span>;
}

/**
 * 増減額の表示。
 * 符号に加えて、増加と減少を色でも示す。
 */
export function DeltaAmount({ value }: Readonly<{ value: string }>) {
  const text = formatDeltaAmount(value);
  const colorClass = text.startsWith("+")
    ? "text-success"
    : text.startsWith("-")
      ? "text-danger"
      : "";
  return <span className={`font-semibold tabular-nums ${colorClass}`}>{text}</span>;
}
