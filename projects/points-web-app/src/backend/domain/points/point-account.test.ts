import { describe, expect, it } from "vite-plus/test";

import { formatAmount, parseAmount } from "../money/amount";
import { spendableBalanceOf } from "./point-account";

/**
 * 現在の最小単位で新しく使える額を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#金額表現
 */
describe("spendableBalanceOf", () => {
  it.each([
    ["1.23", "0.1", "1.2"],
    ["1.0101", "0.01", "1.01"],
    ["5", "5", "5"],
    ["0.03", "0.1", "0"],
    ["0", "1", "0"],
    ["-1.23", "0.1", "0"],
  ])("残高 %s・最小単位 %s では %s を使える", (balance, unit, expected) => {
    const spendable = spendableBalanceOf(parseAmount(balance), parseAmount(unit));

    expect(formatAmount(spendable)).toBe(expected);
  });
});
