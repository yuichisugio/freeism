import BigNumber from "bignumber.js";
import { describe, expect, it } from "vite-plus/test";

import {
  isEvaluationAt,
  type PlannedDirectEvaluation,
  storedEvaluationAtOf,
  takeCommitUnit,
} from "./direct-evaluation";

/**
 * 受領状態と額だけを変えた、計画した件を作る。
 */
function plannedOf(
  index: number,
  status: "RECEIVED" | "UNCLAIMED",
  amount: string,
): PlannedDirectEvaluation {
  return {
    index,
    evaluationCriterionId: "axis",
    recipient: { type: "URL", profileUrls: ["https://github.com/alice"] },
    amount: new BigNumber(amount),
    evaluationMonth: "2026-09",
    evaluationAt: null,
    memo: null,
    resolution: { result: "NO_MATCH" },
    receipt: status === "RECEIVED" ? { status, userId: "user" } : { status },
    recipientKey: "USER:user",
    resolvedAt: 0,
  };
}

describe("評価日時の入力", () => {
  it.each([
    "2026-09",
    "2026-02-28",
    "2024-02-29",
    "2026-09-15T10:20:30Z",
    "2026-09-15T23:59:59.123456789Z",
  ])("%sを受け付ける", (text) => {
    expect(isEvaluationAt(text)).toBe(true);
  });

  it.each([
    "2026-13",
    "2026-9",
    "2026-02-29",
    "2026-04-31",
    "2026-09-15T24:00:00Z",
    "2026-09-15T10:20:30+09:00",
    "2026-09-15T10:20Z",
    "2026-09-15 10:20:30Z",
  ])("%sを受け付けない", (text) => {
    expect(isEvaluationAt(text)).toBe(false);
  });

  it("年月だけの入力は保存する評価日時を持たず、日付・日時は入力のまま保存する", () => {
    expect(storedEvaluationAtOf("2026-09")).toBeNull();
    expect(storedEvaluationAtOf("2026-09-15")).toBe("2026-09-15");
    expect(storedEvaluationAtOf("2026-09-15T10:20:30Z")).toBe("2026-09-15T10:20:30Z");
  });
});

describe("確定の単位", () => {
  it("分配を始めない件をまとめ、正の即時受領の件で単位を閉じる", () => {
    const planned = [
      plannedOf(0, "UNCLAIMED", "100"),
      plannedOf(1, "RECEIVED", "0"),
      plannedOf(2, "RECEIVED", "-5"),
      plannedOf(3, "RECEIVED", "10"),
      plannedOf(4, "RECEIVED", "20"),
      plannedOf(5, "UNCLAIMED", "1"),
    ];

    const first = takeCommitUnit(planned);
    const second = takeCommitUnit(first.rest);
    const third = takeCommitUnit(second.rest);

    expect(first.unit.map(({ index }) => index)).toEqual([0, 1, 2, 3]);
    expect(second.unit.map(({ index }) => index)).toEqual([4]);
    expect(third).toEqual({ unit: [planned[5]], rest: [] });
  });

  it("分配を始めない件が続いても、1単位を上限の件数で閉じる", () => {
    const planned = Array.from({ length: 5 }, (_, index) => plannedOf(index, "UNCLAIMED", "1"));

    const first = takeCommitUnit(planned, 2);
    const second = takeCommitUnit(first.rest, 2);

    expect(first.unit.map(({ index }) => index)).toEqual([0, 1]);
    expect(second.unit.map(({ index }) => index)).toEqual([2, 3]);
    expect(second.rest.map(({ index }) => index)).toEqual([4]);
  });
});
