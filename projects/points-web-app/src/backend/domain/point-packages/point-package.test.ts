import { describe, expect, it } from "vite-plus/test";

import { anonymousLabelOf, normalizeComponentWeights } from "./point-package";

/**
 * 直接の構成の割合の正規化を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#構成する評価軸子パッケージと割合
 */
describe("normalizeComponentWeights", () => {
  it("全割合を最大公約数で割る", () => {
    expect(
      normalizeComponentWeights([
        { type: "AXIS", id: "X", weight: 2 },
        { type: "PACKAGE", id: "Q", weight: 6 },
      ]),
    ).toEqual([
      { type: "AXIS", id: "X", weight: 1 },
      { type: "PACKAGE", id: "Q", weight: 3 },
    ]);
  });

  it("合計が安全整数を超える割合は null を返す", () => {
    expect(
      normalizeComponentWeights([
        { type: "AXIS", id: "X", weight: Number.MAX_SAFE_INTEGER },
        { type: "AXIS", id: "Y", weight: 1 },
      ]),
    ).toBeNull();
  });
});

/**
 * 匿名名の文字の決め方を確かめる。
 */
describe("anonymousLabelOf", () => {
  it.each([
    [0, "A"],
    [1, "B"],
    [25, "Z"],
    [26, "AA"],
    [27, "AB"],
    [701, "ZZ"],
    [702, "AAA"],
  ])("一覧の %i 番目（0始まり）は %s とする", (index, label) => {
    expect(anonymousLabelOf(index)).toBe(label);
  });
});
