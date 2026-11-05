import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import type { ExchangeAmountBasis } from "../points/point-ledger-entry";
import { quoteExchange } from "./exchange";

/**
 * 倍率・両軸の単位・入力から、交換の額を求めた結果を文字列にする。
 */
function quote(
  {
    multiplier,
    sourceUnit,
    targetUnit,
  }: { multiplier: string; sourceUnit: string; targetUnit: string },
  basis: ExchangeAmountBasis,
  amount: string,
) {
  const result = quoteExchange({
    multiplier: new BigNumber(multiplier),
    sourceMinimumUnit: new BigNumber(sourceUnit),
    targetMinimumUnit: new BigNumber(targetUnit),
    input: { basis, amount: new BigNumber(amount) },
  });
  if (result === null) return null;
  return {
    consumedAmount: result.consumedAmount.toFixed(),
    receivedAmount: result.receivedAmount.toFixed(),
    unusedSourceAmount: result.unusedSourceAmount?.toFixed() ?? null,
  };
}

/**
 * 交換の一組と組数から、実消費額・実受取額・上限の未使用額を求めることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#ポイント交換する機能
 */
describe("交換の額の計算", () => {
  const unitOneTenth = { multiplier: "0.35", sourceUnit: "1", targetUnit: "0.1" };

  it("元の単位1・先の単位0.1・倍率0.35では、上限3から一組（元2・先0.7）を交換し、未使用額1を返す", () => {
    expect(quote(unitOneTenth, "SOURCE_AMOUNT", "3")).toEqual({
      consumedAmount: "2",
      receivedAmount: "0.7",
      unusedSourceAmount: "1",
    });
  });

  it("同じ条件で希望最低受取額1.1なら、希望額以上になる二組（元4・先1.4）を交換する", () => {
    expect(quote(unitOneTenth, "TARGET_AMOUNT", "1.1")).toEqual({
      consumedAmount: "4",
      receivedAmount: "1.4",
      unusedSourceAmount: null,
    });
  });

  it("同じ条件で上限1なら、一組にも満たないため組数0として null を返す", () => {
    expect(quote(unitOneTenth, "SOURCE_AMOUNT", "1")).toBeNull();
  });

  it("両軸の単位0.0001・倍率3で希望額0.0001なら、元0.0001で0.0003を受け取る", () => {
    expect(
      quote(
        { multiplier: "3", sourceUnit: "0.0001", targetUnit: "0.0001" },
        "TARGET_AMOUNT",
        "0.0001",
      ),
    ).toEqual({ consumedAmount: "0.0001", receivedAmount: "0.0003", unusedSourceAmount: null });
  });

  it("倍率0.5なら、元100で50を受け取り、上限をすべて使い切る", () => {
    expect(
      quote({ multiplier: "0.5", sourceUnit: "1", targetUnit: "1" }, "SOURCE_AMOUNT", "100"),
    ).toEqual({ consumedAmount: "100", receivedAmount: "50", unusedSourceAmount: "0" });
  });

  it("希望額が一組の受取額の倍数なら、ちょうどその組数を交換する", () => {
    expect(quote(unitOneTenth, "TARGET_AMOUNT", "1.4")).toMatchObject({
      consumedAmount: "4",
      receivedAmount: "1.4",
    });
  });

  it("30桁の額も、途中で丸めずに計算する", () => {
    expect(
      quote(
        { multiplier: "1", sourceUnit: "0.0001", targetUnit: "0.0001" },
        "SOURCE_AMOUNT",
        "123456789012345678901234567890.1234",
      ),
    ).toEqual({
      consumedAmount: "123456789012345678901234567890.1234",
      receivedAmount: "123456789012345678901234567890.1234",
      unusedSourceAmount: "0",
    });
  });
});
