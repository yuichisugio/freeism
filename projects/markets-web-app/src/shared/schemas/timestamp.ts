import * as v from "valibot";

/**
 * フォーム・CSV・APIで入力する、時差を含むRFC 3339の日時。
 * 検証した後は、`Date`で受け取る。
 */
export const timestampInputSchema = v.pipe(
  v.string(),
  v.isoTimestamp(),
  v.check(isCalendarDate),
  v.examples(["2026-07-11T21:00:00+09:00"]),
  v.toDate(),
);

// --------------------------------------------------

/**
 * 日付の部分が、暦にある日かを判定する。
 * `Date`は2月30日などを翌月の日付へ読み替えるためである。
 * 書式の誤りは`isoTimestamp()`が報告するため、ここでは誤りとしない。
 */
function isCalendarDate(timestamp: string): boolean {
  const day = new Date(timestamp.slice(0, 10)).getUTCDate();
  return Number.isNaN(day) || day === Number(timestamp.slice(8, 10));
}
