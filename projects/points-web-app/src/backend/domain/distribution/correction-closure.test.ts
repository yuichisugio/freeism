import { describe, expect, it } from "vite-plus/test";

import {
  type AxisDependency,
  type ClosureAxis,
  expandCorrectionClosure,
  type LedgerPosition,
} from "./correction-closure";

/**
 * 時刻だけを変えた位置を作る。
 */
function at(time: number): LedgerPosition {
  return { at: time, id: `origin_${String(time).padStart(3, "0")}` };
}

/**
 * `読む軸>配る軸@時刻`の文字列から、元取引が読んだ軸と配る軸を作る。
 * 読む軸が`?`なら、まだ読む軸が分からない未完了の初回の分配とする。
 */
function dependenciesOf(...specs: string[]): AxisDependency[] {
  return specs.map((spec) => {
    const [axes, time] = spec.split("@") as [string, string];
    const [read, distributed] = axes.split(">") as [string, string];
    return {
      originPosition: at(Number(time)),
      readCriterionId: read === "?" ? null : read,
      distributedCriterionId: distributed,
    };
  });
}

/**
 * 閉包を`軸@時刻`の文字列にする。
 */
function describeClosure(closure: readonly ClosureAxis[]): string[] {
  return closure.map(({ evaluationCriterionId, from }) => `${evaluationCriterionId}@${from.at}`);
}

/**
 * 訂正の契機の、計算し直す軸と位置の閉包を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 */
describe("訂正の閉包", () => {
  it("閉包の軸をその位置以後に読んだ元取引の配る軸を、その元取引の位置から足す", () => {
    const closure = expandCorrectionClosure(
      [{ evaluationCriterionId: "Y", from: at(10) }],
      dependenciesOf("Y>Z@5", "Y>Z@20", "Z>W@30", "Z>Y@25", "W>V@15"),
    );

    expect(describeClosure(closure)).toEqual(["W@30", "Y@10", "Z@20"]);
  });

  it("軸の位置が前へ動いたら、その位置以後に読んだ元取引を足し直す", () => {
    const closure = expandCorrectionClosure(
      [{ evaluationCriterionId: "Y", from: at(10) }],
      dependenciesOf("Y>Z@20", "Z>U@14", "Y>Z@12"),
    );

    expect(describeClosure(closure)).toEqual(["U@14", "Y@10", "Z@12"]);
  });

  it("同じ軸の種は、最も前の位置にまとめる", () => {
    const closure = expandCorrectionClosure(
      [
        { evaluationCriterionId: "Y", from: at(20) },
        { evaluationCriterionId: "Y", from: at(10) },
        { evaluationCriterionId: "X", from: at(30) },
      ],
      [],
    );

    expect(describeClosure(closure)).toEqual(["X@30", "Y@10"]);
  });

  it("同じ時刻の位置は、元取引のIDで比べる", () => {
    const closure = expandCorrectionClosure(
      [{ evaluationCriterionId: "Y", from: { at: 10, id: "origin_b" } }],
      [
        {
          originPosition: { at: 10, id: "origin_a" },
          readCriterionId: "Y",
          distributedCriterionId: "Z",
        },
        {
          originPosition: { at: 10, id: "origin_c" },
          readCriterionId: "Y",
          distributedCriterionId: "W",
        },
      ],
    );

    expect(describeClosure(closure)).toEqual(["W@10", "Y@10"]);
  });

  it("未完了の初回の分配は、閉包のどれかの軸の位置以後なら、配る軸を足す", () => {
    const closure = expandCorrectionClosure(
      [{ evaluationCriterionId: "Y", from: at(10) }],
      dependenciesOf("?>Z@5", "?>W@15"),
    );

    expect(describeClosure(closure)).toEqual(["W@15", "Y@10"]);
  });
});
