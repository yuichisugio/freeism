import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import {
  calculateRequiredAmounts,
  calculateShortage,
  calculateTotalPrice,
  toPriceTickCount,
} from "./price.ts";

describe("toPriceTickCount", () => {
  it.each([
    ["1.20", "0.05", "24"],
    ["10", "0.0005", "20000"],
    ["0", "0.5", "0"],
    ["900719925474.0992", "0.0001", "9007199254740992"],
  ])("価格 %s は刻み %s の %s 個分になる", (price, packageTick, expected) => {
    expect(toPriceTickCount(price, packageTick)?.toFixed()).toBe(expected);
  });

  it.each([
    ["1.23", "0.05"],
    ["0.25", "0.5"],
    ["900719925474.0991", "0.0002"],
  ])("価格 %s が刻み %s の倍数でなければ null を返す", (price, packageTick) => {
    expect(toPriceTickCount(price, packageTick)).toBeNull();
  });
});

describe("calculateTotalPrice", () => {
  it("1個の価格に数量を掛ける", () => {
    expect(
      calculateTotalPrice({
        priceTickCount: "20000",
        packageTick: "0.0005",
        quantity: 2,
      }).toFixed(),
    ).toBe("20");
  });
});

describe("calculateRequiredAmounts", () => {
  const xAndY = [
    { evaluationCriterionId: "x", weight: 3 },
    { evaluationCriterionId: "y", weight: 2 },
  ];

  it("1個10ポイントを2個、3対2で支払うと、12ポイントと8ポイントになる", () => {
    expect(
      toTexts(
        calculateRequiredAmounts({
          priceTickCount: new BigNumber(20_000),
          packageTick: "0.0005",
          quantity: 2,
          components: xAndY,
        }),
      ),
    ).toEqual([
      ["x", "12"],
      ["y", "8"],
    ]);
  });

  it.each([
    ["1", "0.3", "0.2"],
    ["2", "0.6", "0.4"],
    ["0", "0", "0"],
  ])("0.5ポイントの刻み %s 個分を、%s と %s に分ける", (priceTickCount, x, y) => {
    expect(
      toTexts(
        calculateRequiredAmounts({
          priceTickCount,
          packageTick: "0.5",
          quantity: 1,
          components: xAndY,
        }),
      ),
    ).toEqual([
      ["x", x],
      ["y", y],
    ]);
  });

  it("割合が有限小数にならなくても、丸めずに求める", () => {
    expect(
      toTexts(
        calculateRequiredAmounts({
          priceTickCount: "1",
          packageTick: "0.0003",
          quantity: 1,
          components: [
            { evaluationCriterionId: "x", weight: 1 },
            { evaluationCriterionId: "y", weight: 2 },
          ],
        }),
      ),
    ).toEqual([
      ["x", "0.0001"],
      ["y", "0.0002"],
    ]);
  });

  it("重みの合計が安全整数の上限でも、正確に分ける", () => {
    expect(
      toTexts(
        calculateRequiredAmounts({
          priceTickCount: "1",
          packageTick: "900719925474.0991",
          quantity: 1,
          components: [
            { evaluationCriterionId: "x", weight: 9007199254740990 },
            { evaluationCriterionId: "y", weight: 1 },
          ],
        }),
      ),
    ).toEqual([
      ["x", "900719925474.099"],
      ["y", "0.0001"],
    ]);
  });

  it("安全整数を超える桁の必要額を正確に求める", () => {
    expect(
      toTexts(
        calculateRequiredAmounts({
          priceTickCount: "9007199254740992",
          packageTick: "0.0001",
          quantity: 1,
          components: [{ evaluationCriterionId: "x", weight: 1 }],
        }),
      ),
    ).toEqual([["x", "900719925474.0992"]]);
  });
});

describe("calculateShortage", () => {
  it.each([
    ["12", "5.5", "6.5"],
    ["12", "12", "0"],
    ["12", "100", "0"],
    ["12", "-3", "15"],
    ["0", "-3", "3"],
  ])("必要額 %s に対して残高 %s なら、不足額は %s になる", (requiredAmount, balance, expected) => {
    expect(calculateShortage(requiredAmount, balance).toFixed()).toBe(expected);
  });
});

/** 評価軸IDと必要額の文字列の組にする。 */
function toTexts(requiredAmounts: ReturnType<typeof calculateRequiredAmounts>) {
  return requiredAmounts.map(({ evaluationCriterionId, requiredAmount }) => [
    evaluationCriterionId,
    requiredAmount.toFixed(),
  ]);
}
