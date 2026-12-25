/**
 * Unixミリ秒を、RFC 3339のUTCの日時にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#csvファイル日時
 */
export function toRfc3339(time: number): string {
  return new Date(time).toISOString();
}
