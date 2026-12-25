import type { DistributionBasis } from "../auto-distribution/auto-distribution-setting";
import { TICKS_PER_POINT } from "../money/amount-ticks";
import { allocateByLargestRemainder } from "./largest-remainder";
import { compareRecipientKeys, compareTexts } from "./recipient-key";

/**
 * 展開後の計算元の評価軸と、その割合（正の整数）。
 */
export interface CriterionWeight {
  evaluationCriterionId: string;
  weight: bigint;
}

/**
 * 評価軸ID → 受取先キー → 評価の正負合算（ticks）。
 * 載っていない受取先は、重み0として扱う。
 */
export type EvaluationWeights = ReadonlyMap<string, ReadonlyMap<string, bigint>>;

/**
 * 分配元の、元取引の基準時刻の設定。
 * `distributionValueTicks`は、`PERCENT`では百分率、`FIXED_AMOUNT`では固定額をticksにした値とする。
 * `criterionWeights`は、登録パッケージを展開し、基準時刻で停止中の評価軸を除いた後の割合とする。
 */
export interface DistributorSetting {
  distributionBasis: DistributionBasis;
  distributionValueTicks: bigint;
  criterionWeights: readonly CriterionWeight[];
}

/**
 * 1回の分配の入力。
 * 金額はticksとし、`unitTicks`は配るポイントの評価軸の最小単位とする。
 */
export interface DistributionInput {
  sourceRecipientKey: string;
  receivedTicks: bigint;
  unitTicks: bigint;
  setting: DistributorSetting;
  evaluationWeights: EvaluationWeights;
}

/**
 * 1人の受取先への割当。
 */
export interface RecipientAllocation {
  recipientKey: string;
  ticks: bigint;
}

/**
 * 1回の分配の結果。
 * `NOT_STARTED`は分配を始めない場合、`NOT_ESTABLISHED`は全員へ最小単位以上を配れない場合とする。
 * `ESTABLISHED`では、分配元本人への割当を`selfTicks`へ、他者への割当を受取先キーの順で`allocations`へ入れる。
 */
export type DistributionResult =
  | { status: "NOT_STARTED" }
  | { status: "NOT_ESTABLISHED"; frameTicks: bigint }
  | {
      status: "ESTABLISHED";
      frameTicks: bigint;
      selfTicks: bigint;
      allocations: RecipientAllocation[];
    };

/**
 * 受取額と分配元の設定から、1回の分配を計算する。
 * 受取額が最小単位以下、分配枠が最小単位未満、または正の重みを持つ計算元の軸が残らなければ、分配を始めない。
 * 分配枠を最小単位の数で軸へ、各軸の額を正の重みで受取先へ、どちらも最大剰余法で配ってから受取先ごとに合算する。
 * 残った軸のどれかで正の重みを持つ全員（分配元本人を含む）が最小単位以上なら成立とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#配分の計算順序
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#合算単位と端数
 * @see ./calculate-distribution.test.ts
 */
export function calculateDistribution(input: DistributionInput): DistributionResult {
  const { sourceRecipientKey, receivedTicks, unitTicks, setting, evaluationWeights } = input;
  if (receivedTicks <= unitTicks) return { status: "NOT_STARTED" };
  const frameTicks = frameTicksOf(receivedTicks, unitTicks, setting);
  if (frameTicks === 0n) return { status: "NOT_STARTED" };
  const criteria = positiveCriteriaOf(setting.criterionWeights, evaluationWeights);
  if (criteria.length === 0) return { status: "NOT_STARTED" };

  const units = frameTicks / unitTicks;
  // 枠の単位数が対象の人数より少なければ、配らなくても誰かが0になるため、不成立と分かる。
  const recipientCount = new Set(
    criteria.flatMap(({ recipients }) => recipients.map(({ recipientKey }) => recipientKey)),
  ).size;
  if (units < BigInt(recipientCount)) return { status: "NOT_ESTABLISHED", frameTicks };
  const unitsByRecipient = allocateUnits(units, criteria);
  if ([...unitsByRecipient.values()].some((recipientUnits) => recipientUnits === 0n)) {
    return { status: "NOT_ESTABLISHED", frameTicks };
  }
  const allocations = [...unitsByRecipient]
    .filter(([recipientKey]) => recipientKey !== sourceRecipientKey)
    .map(([recipientKey, units]) => ({ recipientKey, ticks: units * unitTicks }))
    .toSorted((left, right) => compareRecipientKeys(left.recipientKey, right.recipientKey));
  return {
    status: "ESTABLISHED",
    frameTicks,
    selfTicks: (unitsByRecipient.get(sourceRecipientKey) ?? 0n) * unitTicks,
    allocations,
  };
}

// --------------------------------------------------

/**
 * 正の重みを持つ受取先が残った計算元の軸。
 */
interface PositiveCriterion {
  evaluationCriterionId: string;
  weight: bigint;
  recipients: { recipientKey: string; weight: bigint }[];
}

/**
 * 分配枠を求める。
 * 割合は受取額×割合÷100、固定額は受取額と固定額の小さい方とし、どちらも最小単位へ切り下げる。
 */
function frameTicksOf(
  receivedTicks: bigint,
  unitTicks: bigint,
  { distributionBasis, distributionValueTicks }: DistributorSetting,
): bigint {
  if (distributionBasis === "PERCENT") {
    // 割合もticksのため、100％は`100 × TICKS_PER_POINT`になる。
    const denominator = 100n * TICKS_PER_POINT * unitTicks;
    return ((receivedTicks * distributionValueTicks) / denominator) * unitTicks;
  }
  const cappedTicks =
    distributionValueTicks < receivedTicks ? distributionValueTicks : receivedTicks;
  return (cappedTicks / unitTicks) * unitTicks;
}

/**
 * 各軸の重みを`max(0, 重み)`にし、正の重みの合計が0の軸を除く。
 */
function positiveCriteriaOf(
  criterionWeights: readonly CriterionWeight[],
  evaluationWeights: EvaluationWeights,
): PositiveCriterion[] {
  return criterionWeights
    .map(({ evaluationCriterionId, weight }) => ({
      evaluationCriterionId,
      weight,
      recipients: [...(evaluationWeights.get(evaluationCriterionId) ?? [])]
        .filter(([, recipientWeight]) => recipientWeight > 0n)
        .map(([recipientKey, recipientWeight]) => ({ recipientKey, weight: recipientWeight })),
    }))
    .filter(({ recipients }) => recipients.length > 0);
}

/**
 * 分配枠の単位数を軸へ配り、各軸の単位数を受取先へ配って、受取先ごとに合算する。
 * 同じ剰余は、軸の間では評価軸IDの昇順、軸の中では受取先キーの順で先に配る。
 * 正の重みを持つ全員を、単位数0でも結果に含める。
 */
function allocateUnits(units: bigint, criteria: readonly PositiveCriterion[]): Map<string, bigint> {
  const unitsByRecipient = new Map<string, bigint>();
  const criterionUnits = allocateByLargestRemainder(units, criteria, (left, right) =>
    compareTexts(left.evaluationCriterionId, right.evaluationCriterionId),
  );
  criteria.forEach(({ recipients }, index) => {
    const recipientUnits = allocateByLargestRemainder(
      criterionUnits[index]!,
      recipients,
      (left, right) => compareRecipientKeys(left.recipientKey, right.recipientKey),
    );
    recipients.forEach(({ recipientKey }, recipientIndex) => {
      unitsByRecipient.set(
        recipientKey,
        (unitsByRecipient.get(recipientKey) ?? 0n) + recipientUnits[recipientIndex]!,
      );
    });
  });
  return unitsByRecipient;
}
