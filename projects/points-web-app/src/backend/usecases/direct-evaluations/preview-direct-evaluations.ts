import {
  calculateDistribution,
  type EvaluationWeights,
} from "../../domain/distribution/calculate-distribution";
import {
  type DistributionDepthContext,
  rootNodeOf,
} from "../../domain/distribution/distribution-tree";
import {
  confirmationOf,
  type DirectEvaluationConfirmation,
  type DirectEvaluationInput,
  type PlannedDirectEvaluation,
  startsDistribution,
} from "../../domain/direct-evaluations/direct-evaluation";
import type { EvaluationCriterion } from "../../domain/evaluation-criteria/evaluation-criterion";
import { createPrefixedId } from "../../domain/ids/prefixed-id";
import { formatTicks, toTicks } from "../../domain/money/amount-ticks";
import {
  type DepthLoaderDependencies,
  DepthLoader,
} from "../distribution/distribution-depth-loader";
import type { D1CallBudget } from "../ports/d1-call-budget";
import {
  type DirectEvaluationPlanningDependencies,
  planDirectEvaluations,
  validationHashOf,
} from "./plan-direct-evaluations";

/**
 * 確認の応答の1件。
 * `distributedAmount`は、受取人の自動分配の最初の深さで他の人へ渡る額の見積もりとする。
 */
export type DirectEvaluationPreviewEntry = Omit<
  DirectEvaluationConfirmation,
  "recipient" | "memo"
> & {
  distributedAmount: string;
};

/**
 * 確認が使う依存。
 * 分配の見積もりには、分配のエンジンと同じ設定・重みの読み出し先と、その実行のD1の呼び出しの予算を使う。
 */
export interface DirectEvaluationPreviewDependencies extends DirectEvaluationPlanningDependencies {
  distributionSources: DepthLoaderDependencies;
  budget: D1CallBudget;
}

/**
 * 登録する直接評価を計画し、各件の照合結果・受領状態・分配の見積もりと、登録で送り返す`validationHash`を返す。
 * 何も書かない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#query-apiv1direct-evaluationspreview
 * @see ../../http/routes/direct-evaluation-routes.worker.test.ts
 */
export async function previewDirectEvaluations(
  deps: DirectEvaluationPreviewDependencies,
  {
    actorId,
    evaluationCriterionId,
    entries,
  }: { actorId: string; evaluationCriterionId: string; entries: readonly DirectEvaluationInput[] },
): Promise<{ entries: DirectEvaluationPreviewEntry[]; validationHash: string }> {
  const { criterion, planned } = await planDirectEvaluations(deps, {
    actorId,
    evaluationCriterionId,
    entries: entries.map((input, index) => ({ index, input })),
  });
  const distributedTicks = await estimateFirstDistributions(deps, criterion, planned);
  const confirmations = planned.map(confirmationOf);
  return {
    entries: confirmations.map(
      ({ recipient: _recipient, memo: _memo, ...confirmation }, index) => ({
        ...confirmation,
        distributedAmount: formatTicks(distributedTicks[index]!),
      }),
    ),
    validationHash: await validationHashOf(evaluationCriterionId, confirmations),
  };
}

// --------------------------------------------------

/**
 * 正の即時受領の各件について、受取人の基準時刻（今）の設定と今の重みで、最初の深さで他の人へ渡る額を見積もる。
 * 重みには、その件の額を含めず、前の件の額を受取先ごとに足す。
 * 見積もりのため、位置が前の未完了の分配を待たない。
 * 分配を始めない件は0とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配を始める時点
 */
async function estimateFirstDistributions(
  { distributionSources, budget, clock }: DirectEvaluationPreviewDependencies,
  criterion: EvaluationCriterion,
  planned: readonly PlannedDirectEvaluation[],
): Promise<bigint[]> {
  const roots = planned.filter(startsDistribution);
  if (roots.length === 0) return planned.map(() => 0n);
  const loader = new DepthLoader(
    distributionSources,
    {
      originLedgerEntryId: createPrefixedId("ledger"),
      referenceAt: clock(),
      evaluationCriterionId: criterion.id,
      affectsEvaluationTotal: true,
    },
    budget,
    { reservedCalls: 0, waitsForEarlierOrigins: false },
  );
  const distributorKeys = [...new Set(roots.map(({ recipientKey }) => recipientKey))];
  const context = await loader.load({
    depth: 0,
    distributors: distributorKeys.map((recipientKey) => rootNodeOf(recipientKey, 0n)),
    receipts: [],
  });
  if (context === null) return planned.map(() => 0n);
  const unitTicks = toTicks(criterion.minimumUnit);
  const earlierTicks = new Map<string, bigint>();
  return planned.map((entry) => {
    const receivedTicks = toTicks(entry.amount);
    const distributed = startsDistribution(entry)
      ? distributedTicksOf(context, {
          sourceRecipientKey: entry.recipientKey,
          receivedTicks,
          unitTicks,
          evaluationWeights: withEarlierEntries(
            context.evaluationWeights,
            criterion.id,
            earlierTicks,
          ),
        })
      : 0n;
    earlierTicks.set(
      entry.recipientKey,
      (earlierTicks.get(entry.recipientKey) ?? 0n) + receivedTicks,
    );
    return distributed;
  });
}

/**
 * 1回の分配で、分配元以外へ渡る額の合計を返す。
 * 設定がない・分配を始めない・不成立なら0とする。
 */
function distributedTicksOf(
  { distributorSettings }: DistributionDepthContext,
  input: {
    sourceRecipientKey: string;
    receivedTicks: bigint;
    unitTicks: bigint;
    evaluationWeights: EvaluationWeights;
  },
): bigint {
  const setting = distributorSettings.get(input.sourceRecipientKey);
  if (setting === undefined) return 0n;
  const result = calculateDistribution({ ...input, setting });
  if (result.status !== "ESTABLISHED") return 0n;
  return result.allocations.reduce((sum, { ticks }) => sum + ticks, 0n);
}

/**
 * 評価する軸の重みに、前の件の額を受取先ごとに足した重みを返す。
 * 評価する軸がどの分配元の計算元でもなければ、そのまま返す。
 */
function withEarlierEntries(
  weights: EvaluationWeights,
  evaluationCriterionId: string,
  earlierTicks: ReadonlyMap<string, bigint>,
): EvaluationWeights {
  const criterionWeights = weights.get(evaluationCriterionId);
  if (criterionWeights === undefined || earlierTicks.size === 0) return weights;
  const added = new Map(criterionWeights);
  for (const [recipientKey, ticks] of earlierTicks) {
    added.set(recipientKey, (added.get(recipientKey) ?? 0n) + ticks);
  }
  return new Map(weights).set(evaluationCriterionId, added);
}
