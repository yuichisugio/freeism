import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { calculateSettlementPlan, type SettlementTarget } from "./settlement-plan.ts";

/**
 * 順位・配分・落札価格の組み合わせは`winners.test.ts`、必要額の計算は`price.test.ts`で確かめる。
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md#settlement
 */

/** Xが3対Yが2の割合で、価格刻みが0.0005になる、仕様の必要額の計算例の条件。 */
const auction = {
  buyNowPriceTickCount: new BigNumber(20_000),
  pointPackageComponents: [
    { evaluationCriterionId: "x", weight: 3, minimumUnit: "0.0001" },
    { evaluationCriterionId: "y", weight: 2, minimumUnit: "0.0001" },
  ],
};

/** 並べた順に到達した入札から、終了時の精算の対象を作る。 */
function closing(rows: [userId: string, priceTickCount: number, quantity: number][]) {
  return {
    type: "CLOSING",
    remainingQuantity: 2,
    bids: rows.map(([userId, priceTickCount, quantity], index) => ({
      userId,
      pointsConnectionId: `${userId}-connection`,
      priceTickCount: new BigNumber(priceTickCount),
      quantity,
      reachedSequence: index + 1,
    })),
  } satisfies SettlementTarget;
}

const buyNow = {
  type: "BUY_NOW",
  userId: "buyer",
  pointsConnectionId: "buyer-connection",
  quantity: 2,
} satisfies SettlementTarget;

/** 金額を文字列に直した計画を返す。 */
function plan(target: SettlementTarget, rejectedUserIds: string[] = []) {
  return calculateSettlementPlan({
    auction,
    target,
    rejectedUsers: rejectedUserIds.map((userId) => ({ userId, reason: "INSUFFICIENT_BALANCE" })),
  }).map(({ userId, pointsConnectionId, quantity, unitPrice, components }) => [
    userId,
    pointsConnectionId,
    quantity,
    unitPrice.toFixed(),
    components.map(
      ({ evaluationCriterionId, requiredAmount }) =>
        `${evaluationCriterionId}:${requiredAmount.toFixed()}`,
    ),
  ]);
}

describe("終了時の精算", () => {
  const target = closing([
    ["a", 10_000, 1],
    ["b", 20_000, 1],
    ["c", 30_000, 1],
  ]);

  it("順位の順に、落札者・固定した名義・数量・1個当たりの価格・軸ごとの必要額を求める", () => {
    expect(plan(target)).toEqual([
      ["c", "c-connection", 1, "5.0005", ["x:3.0003", "y:2.0002"]],
      ["b", "b-connection", 1, "5.0005", ["x:3.0003", "y:2.0002"]],
    ]);
  });

  it("除外した人を除いて、次点の繰り上げと価格を計算し直す", () => {
    expect(plan(target, ["b"])).toEqual([
      ["c", "c-connection", 1, "0", ["x:0", "y:0"]],
      ["a", "a-connection", 1, "0", ["x:0", "y:0"]],
    ]);
  });

  it("途中の額へ到達した順で価格を決める", () => {
    // bは5へaより先に到達しているため、7へ上げた後も、aと同じ5を支払う。
    expect(
      plan(
        closing([
          ["b", 5, 2],
          ["a", 5, 1],
          ["b", 7, 2],
        ]),
      ),
    ).toEqual([["b", "b-connection", 2, "0.0025", ["x:0.003", "y:0.002"]]]);
  });

  it("入札がないか、全員が除外されたら、落札者はいない", () => {
    expect(plan(closing([]))).toEqual([]);
    expect(plan(target, ["a", "b", "c"])).toEqual([]);
  });
});

describe("即時購入の精算", () => {
  it("購入者1人が、即決価格で全数量を支払う", () => {
    expect(plan(buyNow)).toEqual([["buyer", "buyer-connection", 2, "10", ["x:12", "y:8"]]]);
  });

  it("購入者が除外されたら、購入者はいない", () => {
    expect(plan(buyNow, ["buyer"])).toEqual([]);
  });
});
