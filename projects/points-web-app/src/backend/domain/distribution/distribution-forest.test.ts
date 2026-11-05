import { describe, expect, it } from "vite-plus/test";

import { formatTicks, toTicks } from "../money/amount-ticks";
import type { DistributorSetting } from "./calculate-distribution";
import { rebuildDistributionProgress } from "./commit-units";
import { resumedDistributorOfForest, traverseDistributionForest } from "./distribution-forest";
import {
  type DistributionDepthRequest,
  type DistributionNode,
  type DistributionResumePoint,
  type DistributionStage,
  rootNodeOf,
} from "./distribution-tree";

const [A, B, C, D] = ["a", "b", "c", "d"].map((id) => `USER:${id}`) as [
  string,
  string,
  string,
  string,
];

/**
 * 配るポイントの評価軸。
 * 評価を起点とする元取引では、受取額をこの軸の重みへ足す。
 */
const DISTRIBUTED = "Y";

/**
 * 配るポイントの評価軸`Y`だけを計算元にする、割合の設定。
 */
function percentOfY(value: string): DistributorSetting {
  return {
    distributionBasis: "PERCENT",
    distributionValueTicks: toTicks(value),
    criterionWeights: [{ evaluationCriterionId: DISTRIBUTED, weight: 1n }],
  };
}

/**
 * 節を、根からの経路の名前（`A>B`）にする。
 */
function pathOf(node: DistributionNode): string {
  const names: string[] = [];
  for (let current: DistributionNode | null = node; current !== null; current = current.parent) {
    names.unshift(current.recipientKey.replace("USER:", "").toUpperCase());
  }
  return names.join(">");
}

/**
 * 段階を、`経路: 割当先=額`の形の文字列にする。
 */
function describeStage({ distributor, children }: DistributionStage): string {
  const parts = children.map(
    ({ recipientKey, receivedTicks }) =>
      `${recipientKey.replace("USER:", "").toUpperCase()}=${formatTicks(receivedTicks)}`,
  );
  return `${pathOf(distributor)}: ${parts.join(" ")}`;
}

/**
 * 根だけの、まだ何も確定していない走査の起点を作る。
 */
function freshFrom(recipientKey: string, amount: string): DistributionResumePoint {
  return { nodes: [rootNodeOf(recipientKey, toTicks(amount))], startedDistributors: new Set() };
}

/**
 * 森を最後まで走査し、段階と、読み出しの要求を返す。
 * 読み出しは、`Y`の重みに要求の受取を足す（評価を起点とする元取引の読み出しと同じ）。
 */
async function traverse(
  trees: readonly DistributionResumePoint[],
  settings: Record<string, DistributorSetting>,
  { stopAtRequest }: { stopAtRequest?: number } = {},
) {
  const requests: DistributionDepthRequest[] = [];
  const stages: DistributionStage[] = [];
  const forest = traverseDistributionForest(
    trees,
    { mode: "OWN_SHARE", unitTicks: toTicks("1") },
    async (request) => {
      requests.push(request);
      if (requests.length === stopAtRequest) return null;
      const weights = new Map([[B, toTicks("100")]]);
      for (const { recipientKey, receivedTicks } of request.receipts) {
        weights.set(recipientKey, (weights.get(recipientKey) ?? 0n) + receivedTicks);
      }
      return {
        distributorSettings: new Map(Object.entries(settings)),
        evaluationWeights: new Map([[DISTRIBUTED, weights]]),
      };
    },
  );
  for await (const stage of forest) stages.push(stage);
  return {
    stages: stages.map(describeStage),
    receipts: requests.map(({ receipts }) =>
      receipts.map((node) => `${pathOf(node)}=${formatTicks(node.receivedTicks)}`),
    ),
  };
}

/**
 * 1つの元取引の複数の根（代用評価の組）の走査を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配を始める時点
 */
describe("代用評価の組の走査", () => {
  it("根を受取先キーの順に1本ずつ走査し、後の根の重みに前の根の木全体を含める", async () => {
    const { stages, receipts } = await traverse([freshFrom(C, "100"), freshFrom(A, "100")], {
      [A]: percentOfY("10"),
      [C]: percentOfY("10"),
    });

    // Aの木はBだけに配り、Cの木はAの根とBの受取を含めた重み（A100・B110）で配る。
    // どちらの根も、最初の分配の重みから除くのは、その根自身の額だけとする。
    expect(stages).toEqual(["A: B=10", "C: A=5 B=5"]);
    expect(receipts).toEqual([
      [],
      ["A=100", "A>B=10"],
      ["A=100", "A>B=10"],
      ["A=100", "A>B=10", "C=100", "C>A=5", "C>B=5"],
    ]);
  });

  it("確定済みの行がある最後の根から再開し、それより前の根の木は確定済みの節を重みに含める", async () => {
    const treeA = rebuildDistributionProgress(
      { ledgerEntryId: "root_a", recipientKey: A, receivedTicks: toTicks("100") },
      [
        {
          id: "credit_b",
          parentLedgerEntryId: "root_a",
          entryType: "DISTRIBUTION_CREDIT",
          recipientKey: B,
          deltaTicks: toTicks("10"),
        },
      ],
    );
    const treeC = rebuildDistributionProgress(
      { ledgerEntryId: "root_c", recipientKey: C, receivedTicks: toTicks("100") },
      [
        {
          id: "credit_a",
          parentLedgerEntryId: "root_c",
          entryType: "DISTRIBUTION_CREDIT",
          recipientKey: A,
          deltaTicks: toTicks("5"),
        },
      ],
    );

    const trees = [treeA, treeC, freshFrom(D, "100")];
    const { stages, receipts } = await traverse(trees, {
      [A]: percentOfY("10"),
      [C]: percentOfY("10"),
    });

    expect(pathOf(resumedDistributorOfForest(trees)!)).toBe("C");
    expect(stages).toEqual(["C: A=5 B=5"]);
    expect(receipts[0]).toEqual(["A=100", "A>B=10"]);
    expect(receipts.at(-1)).toEqual(["A=100", "A>B=10", "C=100", "C>A=5", "C>B=5"]);
  });

  it("何も確定していない森は、計算し直す分配元を持たない", () => {
    expect(resumedDistributorOfForest([freshFrom(C, "100"), freshFrom(A, "100")])).toBeNull();
  });

  it("読み出しが止めたら、後の根へ進まない", async () => {
    const { stages } = await traverse(
      [freshFrom(A, "100"), freshFrom(C, "100")],
      { [A]: percentOfY("10"), [C]: percentOfY("10") },
      { stopAtRequest: 2 },
    );

    expect(stages).toEqual(["A: B=10"]);
  });
});
