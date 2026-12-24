import { formatAmount } from "../../shared/utils/amount.ts";

/**
 * 日時・数値の表示。
 * 形式は日英で共通とし、表示言語によらず固定する。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#多言語に対応
 */

/** 金額の十進数文字列か件数を、桁を区切って表示する。 */
export function formatNumber(value: string | number): string {
  return formatAmount(String(value), "en-US");
}

/** 現地時刻と、並べて示すUTCの時刻。UTCの日付は、現地と違うときだけ付ける。 */
export function formatDateTime(timestamp: string): { local: string; utc: string } {
  const date = new Date(timestamp);
  const local = formatParts(date);
  const utc = formatParts(date, "UTC");
  return {
    local: `${local.day} ${local.time}`,
    utc: `${utc.day === local.day ? "" : `${utc.day} `}${utc.time} UTC`,
  };
}

// --------------------------------------------------

function formatParts(date: Date, timeZone?: string) {
  return {
    day: date.toLocaleDateString("ja-JP", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }),
    time: date.toLocaleTimeString("ja-JP", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }),
  };
}
