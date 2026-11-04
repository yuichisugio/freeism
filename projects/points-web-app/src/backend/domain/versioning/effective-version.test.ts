import { describe, expect, it } from "vite-plus/test";

import { nextEffectiveAt, selectEffectiveVersion } from "./effective-version";

/**
 * 設定のバージョンの選び方と、新しいバージョンの適用開始時刻を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#設定履歴と子パッケージのバージョン管理
 */
describe("selectEffectiveVersion", () => {
  const versions = [
    { id: "later", effectiveAt: 1789030800000 },
    { id: "first", effectiveAt: 1788253200000 },
  ];

  it("適用開始時刻が基準時刻以下のうち、最新のバージョンを選ぶ", () => {
    expect(selectEffectiveVersion(versions, 1788253200125)?.id).toBe("first");
    expect(selectEffectiveVersion(versions, 1789462800000)?.id).toBe("later");
  });

  it("適用開始時刻が基準時刻と等しいバージョンも選ぶ", () => {
    expect(selectEffectiveVersion(versions, 1789030800000)?.id).toBe("later");
  });

  it("基準時刻の時点でバージョンがなければ null を返す", () => {
    expect(selectEffectiveVersion(versions, 1788253199999)).toBeNull();
    expect(selectEffectiveVersion([], 1788253200000)).toBeNull();
  });
});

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
