import { describe, expect, it } from "vite-plus/test";

import { findSubstitutionCycle } from "./substitution-cycle";

/**
 * `付与先>代用元`の文字列から、代用関係の辺を作る。
 */
function edgesOf(...pairs: string[]) {
  return pairs.map((pair) => {
    const [evaluationCriterionId, sourceEvaluationCriterionId] = pair.split(">") as [
      string,
      string,
    ];
    return { evaluationCriterionId, sourceEvaluationCriterionId };
  });
}

/**
 * 同じ月の代用関係の循環の検査を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 */
describe("代用関係の循環", () => {
  it("循環しない代用関係は`null`を返す", () => {
    expect(findSubstitutionCycle(edgesOf("A>B", "B>C"))).toBeNull();
    expect(findSubstitutionCycle(edgesOf("A>C", "B>C"))).toBeNull();
    expect(findSubstitutionCycle([])).toBeNull();
  });

  it("循環する代用関係は、循環を作る軸を辿る順に返す", () => {
    expect(findSubstitutionCycle(edgesOf("A>B", "B>C", "C>A"))).toEqual(["A", "B", "C"]);
    expect(findSubstitutionCycle(edgesOf("X>A", "C>A", "B>C", "A>B"))).toEqual(["A", "B", "C"]);
  });

  it("自分自身を代用元にする設定も循環とする", () => {
    expect(findSubstitutionCycle(edgesOf("A>B", "B>B"))).toEqual(["B"]);
  });
});
