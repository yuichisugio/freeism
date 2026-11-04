/**
 * 適用開始時刻を持つ、設定のバージョン。
 * 時刻はUnixミリ秒とする。
 */
export interface EffectiveVersion {
  effectiveAt: number;
}

/**
 * 適用開始時刻が基準時刻以下のバージョンのうち、適用開始時刻が最も新しいものを返す。
 * 基準時刻の時点でバージョンがなければ`null`を返す。
 * 現在の設定には現在の時刻を、過去分の計算には元の基準時刻を渡す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#設定履歴と子パッケージのバージョン管理
 * @see ./effective-version.test.ts
 */
export function selectEffectiveVersion<TVersion extends EffectiveVersion>(
  versions: readonly TVersion[],
  referenceAt: number,
): TVersion | null {
  let selected: TVersion | null = null;
  for (const version of versions) {
    if (version.effectiveAt > referenceAt) continue;
    if (selected === null || version.effectiveAt > selected.effectiveAt) selected = version;
  }
  return selected;
}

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
