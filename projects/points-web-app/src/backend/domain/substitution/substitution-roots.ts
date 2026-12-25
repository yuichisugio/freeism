import type { RecipientAllocation } from "../distribution/calculate-distribution";
import { compareRecipientKeys } from "../distribution/recipient-key";
import { TICKS_PER_POINT } from "../money/amount-ticks";

/**
 * 1件の元評価から、1つの受取先が受けた額（ticks）。
 * 元評価の根の現在額か、その元評価から分配で受け取った対象の現在額とする。
 * 現在額は初回額と訂正差額の合計とし、引き落とし・不成立の行は含めない。
 */
export interface SubstitutionContribution {
  recipientKey: string;
  ticks: bigint;
}

/**
 * 代用元の額に係数を掛け、付与先の最小単位へ0方向に切り捨てる。
 * 係数も、金額と同じく0.0001を1とするticksで渡す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ./substitution-roots.test.ts
 */
export function substituteTicks(
  sourceTicks: bigint,
  coefficientTicks: bigint,
  unitTicks: bigint,
): bigint {
  // 係数のticksを割ってticksへ戻し、同じ割り算で最小単位の数にする。
  // BigIntの割り算は0方向に切り捨てる。
  return ((sourceTicks * coefficientTicks) / (TICKS_PER_POINT * unitTicks)) * unitTicks;
}

/**
 * 1件の元評価から作る代用評価の根を、受取先キーの順に返す。
 * 同じ受取先の額を先に合計してから係数を掛けるため、別の元評価の額は混ぜずに渡す。
 * 0と負の結果も根にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#貢献評価を代用する仕組みの設定
 * @see ./substitution-roots.test.ts
 */
export function substitutionRootsOf(
  contributions: readonly SubstitutionContribution[],
  coefficientTicks: bigint,
  unitTicks: bigint,
): RecipientAllocation[] {
  const totals = new Map<string, bigint>();
  for (const { recipientKey, ticks } of contributions) {
    totals.set(recipientKey, (totals.get(recipientKey) ?? 0n) + ticks);
  }
  return [...totals]
    .toSorted(([left], [right]) => compareRecipientKeys(left, right))
    .map(([recipientKey, ticks]) => ({
      recipientKey,
      ticks: substituteTicks(ticks, coefficientTicks, unitTicks),
    }));
}
