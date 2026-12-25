import { compareTexts } from "../distribution/recipient-key";

/**
 * 同じ月の代用関係の1本の辺。
 * 付与先の評価軸から、その月の代用元の評価軸へ向かう。
 */
export interface SubstitutionEdge {
  evaluationCriterionId: string;
  sourceEvaluationCriterionId: string;
}

/**
 * 同じ月の代用関係から循環を探し、循環を作る評価軸を辿る順に返す。
 * 自分自身を代用元にする辺も循環とし、その評価軸だけを返す。
 * 循環がなければ`null`を返す。
 * 評価軸IDの昇順に辿るため、同じ辺からは同じ循環を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ./substitution-cycle.test.ts
 */
export function findSubstitutionCycle(edges: readonly SubstitutionEdge[]): string[] | null {
  const sourcesOf = new Map<string, string[]>();
  for (const { evaluationCriterionId, sourceEvaluationCriterionId } of edges) {
    const sources = sourcesOf.get(evaluationCriterionId) ?? [];
    sources.push(sourceEvaluationCriterionId);
    sourcesOf.set(evaluationCriterionId, sources);
  }
  const finished = new Set<string>();
  const path: string[] = [];

  /**
   * 評価軸から代用元を深さ優先で辿り、辿り中の評価軸へ戻ったら、その評価軸からの経路を返す。
   */
  const visit = (criterionId: string): string[] | null => {
    const index = path.indexOf(criterionId);
    if (index !== -1) return path.slice(index);
    if (finished.has(criterionId)) return null;
    path.push(criterionId);
    for (const source of (sourcesOf.get(criterionId) ?? []).toSorted(compareTexts)) {
      const cycle = visit(source);
      if (cycle !== null) return cycle;
    }
    path.pop();
    finished.add(criterionId);
    return null;
  };

  for (const criterionId of [...sourcesOf.keys()].toSorted(compareTexts)) {
    const cycle = visit(criterionId);
    if (cycle !== null) return cycle;
  }
  return null;
}
