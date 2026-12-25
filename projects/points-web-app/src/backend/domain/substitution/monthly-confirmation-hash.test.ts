import { describe, expect, it } from "vite-plus/test";

import { monthlyConfirmationHashOf, validationHashOfMonths } from "./monthly-confirmation-hash";

/**
 * テストの月の確認内容を作る。
 */
function confirmationOf(evaluationMonth: string, deltaAmount: string) {
  return {
    evaluationMonth,
    current: null,
    proposed: { evaluationMode: "DIRECT", sourceEvaluationCriterion: null, coefficient: null },
    summary: { recipientCount: 1, unclaimedCount: 0, positiveTotal: "0", negativeTotal: "0" },
    changes: [{ evaluationMonth, recipientUserId: "u1", deltaAmount }],
    proposedSourceEvaluationCriterionId: null,
  };
}

/**
 * 月別設定の確認内容の検証値を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価代用のapi
 */
describe("月別設定の検証値", () => {
  it("月の検証値は、確認内容のキーの順によらず、増減が変わると変わる", async () => {
    const confirmation = confirmationOf("2026-09", "10");
    const reordered = Object.fromEntries(Object.entries(confirmation).toReversed());

    expect(await monthlyConfirmationHashOf(confirmation)).toBe(
      await monthlyConfirmationHashOf(reordered as typeof confirmation),
    );
    expect(await monthlyConfirmationHashOf(confirmation)).not.toBe(
      await monthlyConfirmationHashOf(confirmationOf("2026-09", "11")),
    );
  });

  it("全部の月の検証値は、月の検証値の並びから求める", async () => {
    const september = await monthlyConfirmationHashOf(confirmationOf("2026-09", "10"));
    const october = await monthlyConfirmationHashOf(confirmationOf("2026-10", "10"));

    expect(await validationHashOfMonths([september, october])).toMatch(/^[0-9a-f]{64}$/);
    expect(await validationHashOfMonths([september, october])).toBe(
      await validationHashOfMonths([september, october]),
    );
    expect(await validationHashOfMonths([september, october])).not.toBe(
      await validationHashOfMonths([october, september]),
    );
  });
});
