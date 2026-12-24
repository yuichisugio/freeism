import { describe, expect, it } from "vite-plus/test";

import {
  calculatePackageTick,
  expandToComponents,
  isBuyNowAllowed,
} from "./point-package-components.ts";

/** 評価軸の割合を作る。 */
function share(evaluationCriterionId: string, weight: number) {
  return { evaluationCriterionId, weight };
}

describe("expandToComponents", () => {
  it("XとYが3対2のパッケージと評価軸Zを1対1で指定すると、3対2対5になる", () => {
    expect(
      expandToComponents([
        { weight: 1, components: [share("x", 3), share("y", 2)] },
        { weight: 1, components: [share("z", 1)] },
      ]),
    ).toEqual([share("x", 3), share("y", 2), share("z", 5)]);
  });

  it("同じ評価軸が複数回現れたら、割合を合計して1つにまとめる", () => {
    expect(
      expandToComponents([
        { weight: 1, components: [share("x", 3), share("y", 2)] },
        { weight: 1, components: [share("x", 1)] },
      ]),
    ).toEqual([share("x", 4), share("y", 1)]);
  });

  it("合計が違うパッケージどうしも、分数のまま展開する", () => {
    expect(
      expandToComponents([
        { weight: 1, components: [share("x", 1), share("y", 2)] },
        { weight: 1, components: [share("z", 1), share("w", 1)] },
      ]),
    ).toEqual([share("x", 2), share("y", 4), share("z", 3), share("w", 3)]);
  });

  it("最も簡単な整数の比にそろえる", () => {
    expect(expandToComponents([{ weight: 1, components: [share("x", 6), share("y", 4)] }])).toEqual(
      [share("x", 3), share("y", 2)],
    );
    expect(
      expandToComponents([
        { weight: 9007199254740991, components: [share("x", 1)] },
        { weight: 9007199254740991, components: [share("y", 1)] },
      ]),
    ).toEqual([share("x", 1), share("y", 1)]);
  });

  it("重み以外の計算条件を引き継ぐ", () => {
    expect(
      expandToComponents([
        { weight: 1, components: [{ ...share("x", 7), minimumUnit: "0.1", buyNowEnabled: true }] },
      ]),
    ).toEqual([{ ...share("x", 1), minimumUnit: "0.1", buyNowEnabled: true }]);
  });

  it("重みの合計が安全整数を超えたら null を返す", () => {
    expect(
      expandToComponents([
        { weight: 9007199254740991, components: [share("x", 1)] },
        { weight: 1, components: [share("y", 1)] },
      ]),
    ).toBeNull();
  });
});

describe("calculatePackageTick", () => {
  it.each([
    {
      name: "3対2で最小単位が0.1と0.05なら0.5",
      components: [
        { weight: 3, minimumUnit: "0.1" },
        { weight: 2, minimumUnit: "0.05" },
      ],
      expected: "0.5",
    },
    {
      name: "3対2で最小単位がどちらも0.0001なら0.0005",
      components: [
        { weight: 3, minimumUnit: "0.0001" },
        { weight: 2, minimumUnit: "0.0001" },
      ],
      expected: "0.0005",
    },
    {
      name: "3対2対5で最小単位がすべて1なら10",
      components: [
        { weight: 3, minimumUnit: "1" },
        { weight: 2, minimumUnit: "1" },
        { weight: 5, minimumUnit: "1" },
      ],
      expected: "10",
    },
    {
      name: "評価軸が1つなら、その最小単位",
      components: [{ weight: 1, minimumUnit: "0.05" }],
      expected: "0.05",
    },
    {
      name: "重みの合計が安全整数の上限でも、桁落ちしない",
      components: [
        { weight: 9007199254740990, minimumUnit: "0.0001" },
        { weight: 1, minimumUnit: "0.0001" },
      ],
      expected: "900719925474.0991",
    },
  ])("$name", ({ components, expected }) => {
    expect(calculatePackageTick(components).toFixed()).toBe(expected);
  });
});

describe("isBuyNowAllowed", () => {
  it("全構成軸が即決を許可する場合だけ、即決価格を設定できる", () => {
    expect(isBuyNowAllowed([{ buyNowEnabled: true }, { buyNowEnabled: true }])).toBe(true);
    expect(isBuyNowAllowed([{ buyNowEnabled: true }, { buyNowEnabled: false }])).toBe(false);
  });
});
