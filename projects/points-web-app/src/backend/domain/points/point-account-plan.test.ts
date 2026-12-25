import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import {
  type AccountReflection,
  type AccountState,
  accountKeyOf,
  applyAccountWrites,
  mergeAccountWrites,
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

/**
 * 口座の最終値を、次の計算が読む口座の状態へ反映することを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#行の処理順と重複
 */
describe("applyAccountWrites", () => {
  it("書き込んだ口座を最終値と次のversionで置き換え、ほかの口座を保ち、元の表を変えない", () => {
    const current = accountsOf("5", "7", 3);
    const other = accountKeyOf(USER, "axis-2");
    current.set(other, {
      balance: new BigNumber(1),
      evaluationTotal: new BigNumber(1),
      version: 9,
    });

    const applied = applyAccountWrites(current, [
      {
        userId: USER,
        evaluationCriterionId: AXIS,
        expectedVersion: 3,
        balance: new BigNumber(2),
        evaluationTotal: new BigNumber(7),
      },
      {
        userId: "user-2",
        evaluationCriterionId: AXIS,
        expectedVersion: null,
        balance: new BigNumber(4),
        evaluationTotal: new BigNumber(0),
      },
    ]);

    const textOfState = (state: AccountState | undefined) => ({
      balance: state?.balance.toFixed(),
      evaluationTotal: state?.evaluationTotal.toFixed(),
      version: state?.version,
    });
    expect(textOfState(applied.get(accountKeyOf(USER, AXIS)))).toEqual({
      balance: "2",
      evaluationTotal: "7",
      version: 4,
    });
    expect(textOfState(applied.get(accountKeyOf("user-2", AXIS)))).toEqual({
      balance: "4",
      evaluationTotal: "0",
      version: 1,
    });
    expect(textOfState(applied.get(other))).toEqual({
      balance: "1",
      evaluationTotal: "1",
      version: 9,
    });
    expect(textOfState(current.get(accountKeyOf(USER, AXIS)))).toEqual({
      balance: "5",
      evaluationTotal: "7",
      version: 3,
    });
  });
});

/**
 * 行ごとの口座の最終値を、1回の確定へまとめることを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#検証確認確定
 */
describe("mergeAccountWrites", () => {
  it("口座ごとに、最初の行の照合するversionと最後の行の値の1件へまとめ、最初に書いた順に並べる", () => {
    const write = (userId: string, expectedVersion: number | null, balance: string) => ({
      userId,
      evaluationCriterionId: AXIS,
      expectedVersion,
      balance: new BigNumber(balance),
      evaluationTotal: new BigNumber(0),
    });

    const merged = mergeAccountWrites([
      write(USER, 3, "5"),
      write("user-2", null, "1"),
      write(USER, 4, "2"),
      write("user-2", 1, "3"),
    ]);

    expect(
      merged.map(({ userId, expectedVersion, balance }) => [
        userId,
        expectedVersion,
        balance.toFixed(),
      ]),
    ).toEqual([
      [USER, 3, "2"],
      ["user-2", null, "3"],
    ]);
  });
});
