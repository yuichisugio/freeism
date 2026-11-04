import { describe, expect, it } from "vite-plus/test";

import { nextEffectiveAt } from "./effective-version";

/**
 * 新しいバージョンの適用開始時刻を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#設定履歴と子パッケージのバージョン管理
 */
describe("nextEffectiveAt", () => {
  it("最初のバージョンと、直前より後の時刻では、今の時刻にする", () => {
    expect(nextEffectiveAt(1788253200000, null)).toBe(1788253200000);
    expect(nextEffectiveAt(1788253200001, 1788253200000)).toBe(1788253200001);
  });

  it("直前のバージョンと同じか前の時刻では、直前の1ミリ秒後にする", () => {
    expect(nextEffectiveAt(1788253200000, 1788253200000)).toBe(1788253200001);
    expect(nextEffectiveAt(1788253199999, 1788253200000)).toBe(1788253200001);
  });
});
