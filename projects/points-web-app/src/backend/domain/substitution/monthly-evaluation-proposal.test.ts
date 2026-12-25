import { describe, expect, it } from "vite-plus/test";

import { formatTicks, toTicks } from "../money/amount-ticks";
import {
  type MonthlyEvaluationRoot,
  proposeMonthlyEvaluationResults,
  type MonthlyEvaluationProposalInput,
  type SubstitutionSourceEvaluation,
} from "./monthly-evaluation-proposal";

const [A, B, C] = ["a", "b", "c"].map((id) => `USER:${id}`) as [string, string, string];
const X = "criterion_x";
const W = "criterion_w";

/**
 * 付与先の月の根を作る。
 * 指定しない項目は、単位0.0001・作成日時1,000の直接評価にする。
 */
function rootOf(
  recipientKey: string,
  amount: string,
  overrides: Partial<Omit<MonthlyEvaluationRoot, "recipientKey" | "currentTicks">> = {},
): MonthlyEvaluationRoot {
  return {
    entryType: "DIRECT_EVALUATION",
    createdAt: 1_000,
    substitutionSourceLedgerEntryId: null,
    substitutionSourceCriterionId: null,
    unitTicks: toTicks("0.0001"),
    ...overrides,
    recipientKey,
    currentTicks: toTicks(amount),
  };
}

/**
 * 代用元の軸`criterionId`の元評価`ledgerEntryId`から作った、代用評価の組の根を作る。
 */
function groupRootOf(
  ledgerEntryId: string,
  criterionId: string,
  recipientKey: string,
  amount: string,
  unit = "0.0001",
): MonthlyEvaluationRoot {
  return rootOf(recipientKey, amount, {
    entryType: "SUBSTITUTION_EVALUATION",
    substitutionSourceLedgerEntryId: ledgerEntryId,
    substitutionSourceCriterionId: criterionId,
    unitTicks: toTicks(unit),
  });
}

/**
 * 元評価と、受取先キー → 額（金額の文字列）の寄与を作る。
 */
function inputOf(
  ledgerEntryId: string,
  contributions: [string, string][],
): SubstitutionSourceEvaluation {
  return {
    ledgerEntryId,
    contributions: contributions.map(([recipientKey, amount]) => ({
      recipientKey,
      ticks: toTicks(amount),
    })),
  };
}

/**
 * 代用評価の設定を作る。
 */
function substitution(sourceEvaluationCriterionId: string, coefficient: string) {
  return {
    evaluationMode: "SUBSTITUTION" as const,
    sourceEvaluationCriterionId,
    coefficientTicks: toTicks(coefficient),
  };
}

const DIRECT = {
  evaluationMode: "DIRECT" as const,
  sourceEvaluationCriterionId: null,
  coefficientTicks: null,
};

/**
 * 試算し、受取先ごとの`名前: 現在額→試算後の額`の並びにする。
 */
function propose(input: Partial<MonthlyEvaluationProposalInput>) {
  const { changes, withinAmountDigits } = proposeMonthlyEvaluationResults({
    current: null,
    versions: [],
    proposal: DIRECT,
    roots: [],
    inputs: [],
    currentUnitTicks: toTicks("0.0001"),
    at: 10_000,
    ...input,
  });
  return {
    changes: changes.map(
      ({ recipientKey, currentTicks, newTicks }) =>
        `${recipientKey.replace("USER:", "")}: ${formatTicks(currentTicks)}→${formatTicks(newTicks)}`,
    ),
    withinAmountDigits,
  };
}

/**
 * 月別設定の試算で、受取先ごとの評価結果（根）の現在額と試算後の額を求める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 */
describe("月の評価結果の試算", () => {
  it("直接評価から代用評価へ切り替えると、直接評価を0にして元評価・受取先ごとに係数を掛ける", () => {
    expect(
      propose({
        proposal: substitution(X, "0.5"),
        roots: [rootOf(A, "100")],
        inputs: [
          inputOf("e1", [
            [A, "100"],
            [B, "40"],
            [C, "10"],
          ]),
        ],
      }).changes,
    ).toEqual(["a: 100→50", "b: 0→20", "c: 0→5"]);
  });

  it("採用していない直接評価は、現在額に含めない", () => {
    expect(
      propose({
        versions: [
          { evaluationMode: "SUBSTITUTION", effectiveAt: 2_000 },
          { evaluationMode: "DIRECT", effectiveAt: 3_000 },
        ],
        roots: [rootOf(A, "100", { createdAt: 1_000 }), rootOf(B, "30", { createdAt: 4_000 })],
      }).changes,
    ).toEqual(["b: 30→30"]);
  });

  it("設定を変えない再計算は、既存の組を変えず、組のない元評価だけを計算する", () => {
    expect(
      propose({
        current: substitution(X, "0.5"),
        proposal: substitution(X, "0.5"),
        roots: [groupRootOf("e1", X, A, "50")],
        inputs: [
          inputOf("e1", [[A, "200"]]),
          inputOf("e2", [
            [A, "10"],
            [B, "4"],
          ]),
        ],
      }).changes,
    ).toEqual(["a: 50→55", "b: 0→2"]);
  });

  it("係数を変えると、既存の組は組の単位、新しい組は今の単位で計算し直す", () => {
    expect(
      propose({
        current: substitution(X, "0.5"),
        proposal: substitution(X, "0.3"),
        roots: [groupRootOf("e1", X, A, "1", "1")],
        inputs: [inputOf("e1", [[A, "3"]]), inputOf("e2", [[B, "3"]])],
      }).changes,
    ).toEqual(["a: 1→0", "b: 0→0.9"]);
  });

  it("代用元を変えると、旧い代用元の組を0にして新しい代用元の元評価から計算する", () => {
    expect(
      propose({
        current: substitution(X, "1"),
        proposal: substitution(W, "1"),
        roots: [groupRootOf("e1", X, A, "10")],
        inputs: [inputOf("w1", [[B, "7"]])],
      }).changes,
    ).toEqual(["a: 10→0", "b: 0→7"]);
  });

  it("代用評価から直接評価へ戻すと全員0、直接評価のままなら変えない", () => {
    expect(
      propose({ current: substitution(X, "1"), roots: [groupRootOf("e1", X, A, "10")] }).changes,
    ).toEqual(["a: 10→0"]);
    expect(propose({ current: DIRECT, roots: [rootOf(A, "100")] }).changes).toEqual(["a: 100→100"]);
  });

  it("金額の桁を超える結果は、桁の超過として返す", () => {
    expect(
      propose({
        proposal: substitution(X, "10"),
        inputs: [inputOf("e1", [[A, "999999999999999999999999999999"]])],
      }).withinAmountDigits,
    ).toBe(false);
    expect(propose({ proposal: substitution(X, "1") }).withinAmountDigits).toBe(true);
  });
});
