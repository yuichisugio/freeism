import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import { formatAmount } from "./amount";
import { formatTicks, fromTicks, toTicks } from "./amount-ticks";

/**
 * 金額と、0.0001の個数（ticks）の相互変換を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
describe("金額とticksの変換", () => {
  it.each([
    ["0", 0n],
    ["1", 10_000n],
    ["1.05", 10_500n],
    ["0.0001", 1n],
    ["-12.5", -125_000n],
    ["999999999999999999999999999999.9999", 9_999_999_999_999_999_999_999_999_999_999_999n],
  ])("%s を %s ticks にする", (amount, ticks) => {
    expect(toTicks(amount)).toBe(ticks);
  });

  it("計算に使う金額からも、ticksを作る", () => {
    expect(toTicks(new BigNumber("0.05"))).toBe(500n);
  });

  it("小数部が4桁を超える金額は、丸めずに拒否する", () => {
    expect(() => toTicks("0.00001")).toThrow();
  });

  it.each([
    [0n, "0"],
    [10_000n, "1"],
    [3_000n, "0.3"],
    [7_500n, "0.75"],
    [1n, "0.0001"],
    [-125_000n, "-12.5"],
    [-1n, "-0.0001"],
  ])("%s ticks を、末尾の0を付けない金額の文字列 %s にする", (ticks, amount) => {
    expect(formatTicks(ticks)).toBe(amount);
  });

  it("ticksを、増減履歴などへ渡す計算用の金額に戻す", () => {
    expect(formatAmount(fromTicks(-125_001n))).toBe("-12.5001");
  });
});
