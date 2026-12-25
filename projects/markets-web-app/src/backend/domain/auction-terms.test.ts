import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { calculatePointTerms, findAuctionViolations } from "./auction-terms.ts";
import type { PointPackageComponent } from "./point-package-components.ts";

const NOW = new Date("2026-07-11T12:00:00Z");

function component(overrides: Partial<PointPackageComponent> = {}): PointPackageComponent {
  return {
    evaluationCriterionId: "x",
    weight: 1,
    minimumUnit: "1",
    buyNowEnabled: true,
    publicName: null,
    ...overrides,
  };
}

describe("calculatePointTerms", () => {
  it("展開後の割合と価格刻みを求める", () => {
    const terms = calculatePointTerms([
      {
        weight: 5,
        components: [
          component({ weight: 3, minimumUnit: "0.1" }),
          component({ evaluationCriterionId: "y", weight: 2, minimumUnit: "0.05" }),
        ],
      },
    ]);
    expect(terms!.components.map(({ weight }) => weight)).toEqual([3, 2]);
    expect(terms!.packageTick.toFixed()).toBe("0.5");
  });

  it("重みの合計が安全整数を超えるか、価格刻みが31桁になれば null を返す", () => {
    const pair = (first: Partial<PointPackageComponent>, second: Partial<PointPackageComponent>) =>
      calculatePointTerms([
        { weight: 1, components: [component(first)] },
        {
          weight: first.weight ?? 1,
          components: [component({ evaluationCriterionId: "y", ...second })],
        },
      ]);
    expect(pair({ weight: Number.MAX_SAFE_INTEGER }, {})).toBeNull();
    // 2を掛けた額が、整数部の30桁に収まるかで分かれる。
    expect(pair({ minimumUnit: "499999999999999999999999999999" }, {})).not.toBeNull();
    expect(pair({ minimumUnit: "500000000000000000000000000000" }, {})).toBeNull();
  });
});

describe("findAuctionViolations", () => {
  const terms = { components: [component()], packageTick: new BigNumber("0.5") };
  const conditions = {
    quantity: 1,
    endsAt: new Date(NOW.getTime() + 1),
    buyNowPrice: "1.5" as string | null,
  };

  it("条件に合う出品には、誤りを返さない", () => {
    expect(findAuctionViolations(conditions, terms, NOW)).toEqual([]);
    expect(findAuctionViolations({ ...conditions, buyNowPrice: "0" }, terms, NOW)).toEqual([]);
  });

  it("終了時刻が現在より後でなければ、範囲外とする", () => {
    expect(findAuctionViolations({ ...conditions, endsAt: NOW }, terms, NOW)).toEqual([
      { path: ["endsAt"], code: "OUT_OF_RANGE" },
    ]);
  });

  it("販売数量に評価軸の数を掛けた値が2,500を超えたら、範囲外とする", () => {
    const withComponents = (count: number) => ({
      ...terms,
      components: Array.from({ length: count }, () => component()),
    });
    const large = { ...conditions, quantity: 500 };
    expect(findAuctionViolations(large, withComponents(5), NOW)).toEqual([]);
    expect(findAuctionViolations(large, withComponents(6), NOW)).toEqual([
      { path: ["quantity"], code: "OUT_OF_RANGE" },
    ]);
  });

  it("即決価格に販売数量を掛けた額が31桁になれば、金額の誤りとする", () => {
    const buyNowPrice = "500000000000000000000000000000";
    expect(findAuctionViolations({ ...conditions, buyNowPrice }, terms, NOW)).toEqual([]);
    expect(findAuctionViolations({ ...conditions, buyNowPrice, quantity: 2 }, terms, NOW)).toEqual([
      { path: ["buyNowPrice"], code: "INVALID_AMOUNT" },
    ]);
  });

  it("即決を許可しない評価軸と、価格刻みの倍数でない即決価格を、どちらも返す", () => {
    const forbidding = {
      ...terms,
      components: [component(), component({ buyNowEnabled: false })],
    };
    expect(findAuctionViolations({ ...conditions, buyNowPrice: "0.7" }, forbidding, NOW)).toEqual([
      { path: ["buyNowPrice"], code: "BUY_NOW_NOT_ALLOWED" },
      { path: ["buyNowPrice"], code: "PRICE_NOT_MULTIPLE_OF_TICK", packageTick: "0.5" },
    ]);
    expect(findAuctionViolations({ ...conditions, buyNowPrice: null }, forbidding, NOW)).toEqual(
      [],
    );
  });

  it("計算条件が求まらなくても、ほかの誤りを返す", () => {
    expect(
      findAuctionViolations({ ...conditions, endsAt: NOW, buyNowPrice: "0.7" }, null, NOW),
    ).toEqual([{ path: ["endsAt"], code: "OUT_OF_RANGE" }]);
  });
});
