import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import {
  type AccountReflection,
  type AccountState,
  accountKeyOf,
  planAccountChanges,
} from "./point-account-plan";

const USER = "user-1";
const AXIS = "axis-1";

/**
 * 1つの口座の現在値を持つ表を作る。
 */
function accountsOf(
  balance: string,
  evaluationTotal = balance,
  version = 3,
): Map<string, AccountState> {
  return new Map([
    [
      accountKeyOf(USER, AXIS),
      { balance: new BigNumber(balance), evaluationTotal: new BigNumber(evaluationTotal), version },
    ],
  ]);
}

/**
 * 同じ口座へ反映する増減を作る。
 * 指定しない項目は、累計評価額へ反映せず残高の不足を検査しない増減とする。
 */
function reflection(
  deltaAmount: string,
  options: Partial<Omit<AccountReflection, "deltaAmount">> = {},
): AccountReflection {
  return {
    userId: USER,
    evaluationCriterionId: AXIS,
    deltaAmount: new BigNumber(deltaAmount),
    affectsEvaluationTotal: false,
    requiresSufficientBalance: false,
    ...options,
  };
}

/**
 * 書き込みの金額を文字列にして、比べやすくする。
 */
function textOf(plan: ReturnType<typeof planAccountChanges>) {
  if (!plan.ok) return plan;
  return plan.writes.map((write) => ({
    ...write,
    balance: write.balance.toFixed(),
    evaluationTotal: write.evaluationTotal.toFixed(),
  }));
}

/**
 * 口座の残高・累計評価額の最終値と、残高不足・桁の検査を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#履歴受領集計値の更新
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#引き落としの検査と拒否
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#金額の検査
 */
describe("planAccountChanges", () => {
  it("同じ口座への複数の増減は、最終値1件の書き込みにまとめる", () => {
    const plan = planAccountChanges(accountsOf("100"), [reflection("7"), reflection("-3")]);

    expect(textOf(plan)).toEqual([
      {
        userId: USER,
        evaluationCriterionId: AXIS,
        expectedVersion: 3,
        balance: "104",
        evaluationTotal: "100",
      },
    ]);
  });

  it("累計評価額へ反映する増減だけを累計評価額に足す", () => {
    const plan = planAccountChanges(new Map(), [
      reflection("100", { affectsEvaluationTotal: true }),
      reflection("-30", { requiresSufficientBalance: true }),
    ]);

    expect(textOf(plan)).toEqual([
      expect.objectContaining({ balance: "70", evaluationTotal: "100" }),
    ]);
  });

  it("口座がまだない本人は0から始め、読んだversionを持たない書き込みにする", () => {
    const plan = planAccountChanges(new Map(), [reflection("5", { affectsEvaluationTotal: true })]);

    expect(textOf(plan)).toEqual([
      expect.objectContaining({ expectedVersion: null, balance: "5", evaluationTotal: "5" }),
    ]);
  });

  it("口座ごとに書き込みを分け、最初に反映した順に並べる", () => {
    const plan = planAccountChanges(new Map(), [
      reflection("1", { evaluationCriterionId: "axis-2" }),
      reflection("2"),
      reflection("3", { evaluationCriterionId: "axis-2" }),
    ]);

    expect(textOf(plan)).toEqual([
      expect.objectContaining({ evaluationCriterionId: "axis-2", balance: "4" }),
      expect.objectContaining({ evaluationCriterionId: AXIS, balance: "2" }),
    ]);
  });

  it("残高を超える消費は、口座を書き込まずに拒否する", () => {
    const plan = planAccountChanges(accountsOf("70"), [
      reflection("-80", { requiresSufficientBalance: true }),
    ]);

    expect(plan).toEqual({
      ok: false,
      reason: "INSUFFICIENT_BALANCE",
      userId: USER,
      evaluationCriterionId: AXIS,
    });
  });

  it("途中で残高が足りなくなる消費は、後の増額で足りる場合も拒否する", () => {
    const plan = planAccountChanges(accountsOf("10"), [
      reflection("-20", { requiresSufficientBalance: true }),
      reflection("50"),
    ]);

    expect(plan).toMatchObject({ ok: false, reason: "INSUFFICIENT_BALANCE" });
  });

  it("残高の不足を検査しない増減では、残高が負になってもよい", () => {
    const plan = planAccountChanges(accountsOf("10"), [
      reflection("-30", { affectsEvaluationTotal: true }),
    ]);

    expect(textOf(plan)).toEqual([
      expect.objectContaining({ balance: "-20", evaluationTotal: "-20" }),
    ]);
  });

  it("今の最小単位より細かい既存の桁も、そのまま正確に足す", () => {
    const plan = planAccountChanges(accountsOf("1.01"), [reflection("0.0001")]);

    expect(textOf(plan)).toEqual([expect.objectContaining({ balance: "1.0101" })]);
  });

  it.each([
    ["増減額", accountsOf("0"), "1".repeat(31)],
    ["反映後の残高", accountsOf("9".repeat(30)), "1"],
  ])("%sの整数部が31桁になる場合は拒否する", (_, accounts, deltaAmount) => {
    const plan = planAccountChanges(accounts, [reflection(deltaAmount)]);

    expect(plan).toEqual({
      ok: false,
      reason: "AMOUNT_OUT_OF_RANGE",
      userId: USER,
      evaluationCriterionId: AXIS,
    });
  });
});
