/**
 * 新しいバージョンの適用開始時刻を決める。
 * 同じ対象のバージョンは適用開始時刻を一意にするため、直前のバージョンと同じか前のミリ秒になるときは、直前の1ミリ秒後にする。
 * 最初のバージョンでは`latestEffectiveAt`を`null`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#設定履歴と子パッケージのバージョン管理
 * @see ./effective-version.test.ts
 */
export function nextEffectiveAt(now: number, latestEffectiveAt: number | null): number {
  return latestEffectiveAt === null ? now : Math.max(now, latestEffectiveAt + 1);
}
