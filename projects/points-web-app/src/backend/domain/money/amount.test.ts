import { describe, expect, it } from "vite-plus/test";

import {
  formatAmount,
  isMultipleOfUnit,
  isWithinAmountDigits,
  parseAmount,
  truncateToUnit,
} from "./amount";

/**
 * bignumber.jsによる金額の計算と、計算結果の十進数文字列を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
describe("金額の計算", () => {
  it("Numberでは区別できない桁も、十進数のまま足し合わせる", () => {
    const sum = parseAmount("900719925474.0991").plus(parseAmount("0.0001"));

    expect(formatAmount(sum)).toBe("900719925474.0992");
  });

  it("負のゼロになる計算結果も、0として文字列にする", () => {
    const truncated = truncateToUnit(parseAmount("-0.01"), parseAmount("0.05"));

    expect(formatAmount(truncated)).toBe("0");
  });

  it.each([
    ["1.2", "0.05", true],
    ["-1.2", "0.05", true],
    ["0", "1", true],
    ["1.23", "0.05", false],
    ["-1.23", "0.05", false],
  ])("%s が最小単位 %s の倍数かを判定する", (amount, unit, expected) => {
    expect(isMultipleOfUnit(parseAmount(amount), parseAmount(unit))).toBe(expected);
  });

  it.each([
    ["0.128", "0.05", "0.1"],
    ["-0.128", "0.05", "-0.1"],
    ["1.2", "0.05", "1.2"],
  ])("%s を最小単位 %s で0方向に切り捨てると %s になる", (amount, unit, expected) => {
    expect(formatAmount(truncateToUnit(parseAmount(amount), parseAmount(unit)))).toBe(expected);
  });

  it("整数部30桁・小数部4桁に収まる計算結果を許可する", () => {
    const amount = parseAmount("999999999999999999999999999999.9998").plus(parseAmount("0.0001"));

    expect(isWithinAmountDigits(amount)).toBe(true);
    expect(isWithinAmountDigits(amount.negated())).toBe(true);
  });

  it("合計で整数部が31桁になる計算結果を拒否する", () => {
    const amount = parseAmount("999999999999999999999999999999.9999").plus(parseAmount("0.0001"));

    expect(isWithinAmountDigits(amount)).toBe(false);
    expect(isWithinAmountDigits(amount.negated())).toBe(false);
  });

  it("掛け算で小数部が5桁になる計算結果を拒否する", () => {
    const amount = parseAmount("0.01").times(parseAmount("0.001"));

    expect(isWithinAmountDigits(amount)).toBe(false);
  });

  it.each([
    ["0", "0"],
    ["1", "0"],
    ["-1", "0"],
  ])("%s を %s で割った有限でない計算結果を拒否する", (dividend, divisor) => {
    const amount = parseAmount(dividend).dividedBy(parseAmount(divisor));

    expect(isWithinAmountDigits(amount)).toBe(false);
  });
});
