import { formatDateTime } from "../i18n/format.ts";

/** 日時。利用者のいる場所の現地時刻と、UTCの時刻を並べて示す。 */
export function DateTime({ value }: { value: string }) {
  const { local, utc } = formatDateTime(value);
  return (
    <time className="tabular-nums" dateTime={value}>
      {local} <span className="text-muted text-[0.9em]">({utc})</span>
    </time>
  );
}
