import { compareTexts } from "./recipient-key";

/**
 * 元取引や訂正の契機の論理的な位置。
 * `(created_at, id)`の順とし、元取引は初回行、契機は`(reference_at, id)`を使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#宛先と配分の重み
 */
export interface LedgerPosition {
  at: number;
  id: string;
}

/**
 * 訂正の契機で計算し直す評価軸と、その軸の重みが変わり始める位置。
 */
export interface ClosureAxis {
  evaluationCriterionId: string;
  from: LedgerPosition;
}

/**
 * 1つの元取引が計算元として読んだ評価軸と、その元取引が配る評価軸。
 * 累計評価額へ反映する元取引だけを渡す。
 * `readCriterionId`が`null`なら、読む軸がまだ分からない未完了の初回の分配とし、閉包のどの軸も読むものとして扱う。
 */
export interface AxisDependency {
  originPosition: LedgerPosition;
  readCriterionId: string | null;
  distributedCriterionId: string;
}

/**
 * 2つの位置を、論理的な順で比べる。
 */
export function comparePositions(left: LedgerPosition, right: LedgerPosition): number {
  return left.at - right.at || compareTexts(left.id, right.id);
}

/**
 * 訂正の閉包を、変わらなくなるまで広げて評価軸IDの順に返す。
 * 閉包の軸をその軸の位置以後に読んだ元取引があれば、その元取引の配る軸を、その元取引の位置から足す。
 * 同じ軸は、最も前の位置にまとめる。
 * 位置が前へ動いた軸は、その位置以後に読んだ元取引を足し直す。
 * 位置が前の未完了の契機の閉包との和は、その閉包を`seeds`へ含めて求める。
 * `dependencies`は読み出した分だけでよく、読み出しと広げることを、閉包が変わらなくなるまで呼び出し側が繰り返してもよい。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#後続取引への訂正
 * @see ./correction-closure.test.ts
 */
export function expandCorrectionClosure(
  seeds: readonly ClosureAxis[],
  dependencies: readonly AxisDependency[],
): ClosureAxis[] {
  const closure = new Map<string, LedgerPosition>();
  const include = (evaluationCriterionId: string, from: LedgerPosition): boolean => {
    const current = closure.get(evaluationCriterionId);
    if (current !== undefined && comparePositions(current, from) <= 0) return false;
    closure.set(evaluationCriterionId, from);
    return true;
  };
  for (const { evaluationCriterionId, from } of seeds) include(evaluationCriterionId, from);
  for (let changed = true; changed;) {
    changed = false;
    for (const dependency of dependencies) {
      if (!readsChangedWeights(dependency, closure)) continue;
      changed = include(dependency.distributedCriterionId, dependency.originPosition) || changed;
    }
  }
  return [...closure]
    .toSorted(([left], [right]) => compareTexts(left, right))
    .map(([evaluationCriterionId, from]) => ({ evaluationCriterionId, from }));
}

// --------------------------------------------------

/**
 * 元取引が、閉包の軸をその軸の位置以後に読んだかを判定する。
 */
function readsChangedWeights(
  { originPosition, readCriterionId }: AxisDependency,
  closure: ReadonlyMap<string, LedgerPosition>,
): boolean {
  const froms = readCriterionId === null ? [...closure.values()] : [closure.get(readCriterionId)];
  return froms.some((from) => from !== undefined && comparePositions(from, originPosition) <= 0);
}
