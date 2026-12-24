/**
 * `Retry-After`の値を、次に試してよい時刻へ変える。
 * HTTP標準の秒数か日時を受け付け、読み取れない値は、ヘッダーがない場合と同じに扱う。
 */
export function toRetryAt(retryAfter: string | undefined): Date | undefined {
  if (retryAfter === undefined) return undefined;
  const retryAt = new Date(
    /^\d+$/.test(retryAfter) ? Date.now() + Number(retryAfter) * 1000 : retryAfter,
  );
  return Number.isNaN(retryAt.getTime()) ? undefined : retryAt;
}
