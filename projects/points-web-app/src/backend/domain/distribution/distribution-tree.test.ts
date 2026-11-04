import { describe, expect, it } from "vite-plus/test";

import type { AutoDistributionMode } from "../evaluation-criteria/evaluation-criterion";
import { formatTicks, toTicks } from "../money/amount-ticks";
import type { DistributorSetting, EvaluationWeights } from "./calculate-distribution";
import {
  childNodeOf,
  type DistributionDepthRequest,
  type DistributionNode,
  type DistributionResumePoint,
  type DistributionStage,
  rootNodeOf,
  traverseDistributionTree,
} from "./distribution-tree";
import { recipientKeyOf } from "./recipient-key";

const [A, B, C, D, E, P, Q] = ["a", "b", "c", "d", "e", "p", "q"].map((id) => `USER:${id}`) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];
const PENDING = recipientKeyOf({ type: "URL", profileUrls: ["https://github.com/pending"] });

/**
 * 受取先キーを、テストで読みやすい名前にする。
 */
function nameOf(recipientKey: string): string {
  return recipientKey === PENDING ? "PENDING" : recipientKey.replace("USER:", "").toUpperCase();
}

/**
 * 節を、根からの経路の名前（`A>B>D`）にする。
 */
function pathOf(node: DistributionNode): string {
  const names: string[] = [];
  for (let current: DistributionNode | null = node; current !== null; current = current.parent) {
    names.unshift(nameOf(current.recipientKey));
  }
  return names.join(">");
}

/**
 * テストの設定。
 * 受取人ごとに`{名前}-axis`という評価軸だけを計算元にし、`to`をその軸の重みにする。
 */
interface TestSetting {
  basis: "PERCENT" | "FIXED_AMOUNT";
  value: string;
  to: Record<string, string>;
}

/**
 * 受取先キーごとのテストの設定から、計算に使う設定と重みを作る。
 */
function contextOf(settings: Record<string, TestSetting>) {
  const distributorSettings = new Map<string, DistributorSetting>();
  const evaluationWeights = new Map<string, Map<string, bigint>>();
  for (const [recipientKey, { basis, value, to }] of Object.entries(settings)) {
    const evaluationCriterionId = `${nameOf(recipientKey)}-axis`;
    distributorSettings.set(recipientKey, {
      distributionBasis: basis,
      distributionValueTicks: toTicks(value),
      criterionWeights: [{ evaluationCriterionId, weight: 1n }],
    });
    evaluationWeights.set(
      evaluationCriterionId,
      new Map(Object.entries(to).map(([key, weight]) => [key, toTicks(weight)])),
    );
  }
  return { distributorSettings, evaluationWeights };
}

/**
 * 割合の設定を作る。
 */
function percent(value: string, to: Record<string, string>): TestSetting {
  return { basis: "PERCENT", value, to };
}

/**
 * 固定額の設定を作る。
 */
function fixed(value: string, to: Record<string, string>): TestSetting {
  return { basis: "FIXED_AMOUNT", value, to };
}

/**
 * 根だけの、まだ何も確定していない走査の起点を作る。
 */
function freshFrom(root: DistributionNode): DistributionResumePoint {
  return { nodes: [root], startedDistributors: new Set() };
}

/**
 * 設定から木を最後まで走査し、段階と、読み出しの要求を返す。
 * 段階は分配元の深さごとにまとめ、`describeStage`の文字列にする。
 * `weightsAt`を渡すと、その深さの重みを要求から作る。
 */
async function traverse(
  start: DistributionResumePoint,
  settings: Record<string, TestSetting>,
  {
    mode = "OWN_SHARE",
    weightsAt,
    stopAtDepth,
  }: {
    mode?: AutoDistributionMode;
    weightsAt?: (request: DistributionDepthRequest) => EvaluationWeights;
    stopAtDepth?: number;
  } = {},
) {
  const { distributorSettings, evaluationWeights } = contextOf(settings);
  const requests: DistributionDepthRequest[] = [];
  const stages: DistributionStage[] = [];
  const traversal = traverseDistributionTree(
    start,
    { mode, unitTicks: toTicks("1") },
    async (request) => {
      requests.push(request);
      if (request.depth === stopAtDepth) return null;
      return {
        distributorSettings,
        evaluationWeights: weightsAt?.(request) ?? evaluationWeights,
      };
    },
  );
  for await (const stage of traversal) stages.push(stage);
  const byDepth = Map.groupBy(stages, (stage) => stage.distributor.depth);
  return {
    depths: [...byDepth.values()].map((ofDepth) => ofDepth.map(describeStage)),
    stages,
    requests,
  };
}

/**
 * 段階を、`経路: 割当先=額`の形の文字列にする。
 * 本人分があれば`self=額`、不成立は`NOT_ESTABLISHED 枠`とする。
 */
function describeStage({ distributor, result }: DistributionStage): string {
  const path = pathOf(distributor);
  if (result.status === "NOT_ESTABLISHED") {
    return `${path}: NOT_ESTABLISHED ${formatTicks(result.frameTicks)}`;
  }
  const parts = result.allocations.map(
    ({ recipientKey, ticks }) => `${nameOf(recipientKey)}=${formatTicks(ticks)}`,
  );
  if (result.selfTicks > 0n) parts.unshift(`self=${formatTicks(result.selfTicks)}`);
  return `${path}: ${parts.join(" ")}`;
}

/**
 * 1つの元取引の段階を作る走査を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#再分配と循環
 */
describe("分配の段階の走査", () => {
  it("受取人ごとに、元取引の基準時刻の設定で再分配する", async () => {
    const { depths } = await traverse(freshFrom(rootNodeOf(A, toTicks("100"))), {
      [A]: percent("30", { [B]: "100", [C]: "100", [PENDING]: "-100" }),
      [B]: fixed("10", { [D]: "1" }),
      [C]: fixed("10", { [E]: "1" }),
    });

    expect(depths).toEqual([["A: B=15 C=15"], ["A>B: D=10", "A>C: E=10"]]);
  });

  it("本人分と、本人が分からない宛先への割当は再分配しない", async () => {
    const { depths, requests } = await traverse(freshFrom(rootNodeOf(A, toTicks("100"))), {
      [A]: percent("30", { [A]: "50", [PENDING]: "50" }),
      [PENDING]: percent("100", { [B]: "1" }),
    });

    expect(depths).toEqual([["A: self=15 PENDING=15"]]);
    expect(requests).toHaveLength(1);
  });

  it("根が本人の分からない宛先なら、分配しない", async () => {
    const { depths, requests } = await traverse(freshFrom(rootNodeOf(PENDING, toTicks("100"))), {
      [PENDING]: percent("30", { [B]: "1" }),
    });

    expect(depths).toEqual([]);
    expect(requests).toEqual([]);
  });

  it("自動分配が無効な受取人と、分配を始めない受取人の段階は作らない", async () => {
    const { depths } = await traverse(freshFrom(rootNodeOf(A, toTicks("100"))), {
      [A]: percent("30", { [B]: "1", [C]: "1" }),
      [B]: percent("1", { [D]: "1" }),
    });

    expect(depths).toEqual([["A: B=15 C=15"]]);
  });

  it("全員に配れない分配は、不成立の段階にして先へ進めない", async () => {
    const { depths } = await traverse(freshFrom(rootNodeOf(A, toTicks("100"))), {
      [A]: percent("30", { [B]: "1", [C]: "999" }),
      [C]: percent("100", { [D]: "1" }),
    });

    expect(depths).toEqual([["A: NOT_ESTABLISHED 30"]]);
  });

  describe("重みに反映する受取", () => {
    it("最初の分配では根の受取額を含めず、後の深さでは根を含む深さ以前の受取を渡す", async () => {
      const { requests } = await traverse(freshFrom(rootNodeOf(A, toTicks("100"))), {
        [A]: percent("30", { [B]: "1", [C]: "1" }),
        [B]: percent("50", { [D]: "1" }),
        [C]: percent("50", { [E]: "1" }),
      });

      expect(
        requests.map(({ depth, distributors, receipts }) => ({
          depth,
          distributors: distributors.map(pathOf),
          receipts: receipts.map(pathOf),
        })),
      ).toEqual([
        { depth: 0, distributors: ["A"], receipts: [] },
        { depth: 1, distributors: ["A>B", "A>C"], receipts: ["A", "A>B", "A>C"] },
        {
          depth: 2,
          distributors: ["A>B>D", "A>C>E"],
          receipts: ["A", "A>B", "A>C", "A>B>D", "A>C>E"],
        },
      ]);
    });

    it("同じ深さで計算した受取は、同じ深さの重みに含めない", async () => {
      // Cの軸の重みは、渡された受取の額をそのまま各受取人の重みにする。
      const { depths } = await traverse(
        freshFrom(rootNodeOf(A, toTicks("100"))),
        {
          [A]: fixed("30", {}),
          [B]: fixed("10", {}),
          [C]: fixed("10", {}),
        },
        {
          weightsAt: ({ receipts }) =>
            new Map([
              [
                "A-axis",
                new Map([
                  [B, 2n],
                  [C, 1n],
                ]),
              ],
              ["B-axis", new Map([[D, 1n]])],
              ["C-axis", new Map(receipts.map((node) => [node.recipientKey, node.receivedTicks]))],
            ]),
          stopAtDepth: 2,
        },
      );

      // Cの計算の重みはA100・B20・C10とし、先に計算したBからDへの10（深さ2の受取）を含めない。
      expect(depths).toEqual([["A: B=20 C=10"], ["A>B: D=10", "A>C: self=1 A=8 B=1"]]);
    });
  });

  describe("循環", () => {
    it("取り分方式では、同じ経路で戻った人の受取額が前回より減っているあいだ再分配を続ける", async () => {
      const { depths } = await traverse(freshFrom(rootNodeOf(A, toTicks("100"))), {
        [A]: percent("50", { [B]: "1" }),
        [B]: percent("50", { [A]: "1" }),
      });

      expect(depths).toEqual([
        ["A: B=50"],
        ["A>B: A=25"],
        ["A>B>A: B=12"],
        ["A>B>A>B: A=6"],
        ["A>B>A>B>A: B=3"],
        ["A>B>A>B>A>B: A=1"],
      ]);
    });

    it("取り分方式では、直前に通ったときから受取額が減っていなければ止める", async () => {
      const { depths } = await traverse(freshFrom(rootNodeOf(A, toTicks("100"))), {
        [A]: fixed("10", { [B]: "1" }),
        [B]: fixed("10", { [A]: "1" }),
      });

      // 深さ2のAは根の100から減っているため続け、深さ3のBは前回の10と同じため止める。
      expect(depths).toEqual([["A: B=10"], ["A>B: A=10"], ["A>B>A: B=10"]]);
    });

    it("追加発行方式では、同じ経路で同じ人に戻ったら止める", async () => {
      const { depths } = await traverse(
        freshFrom(rootNodeOf(A, toTicks("100"))),
        {
          [A]: percent("50", { [B]: "1" }),
          [B]: percent("50", { [A]: "1" }),
        },
        { mode: "ADDITIONAL_ISSUANCE" },
      );

      expect(depths).toEqual([["A: B=50"], ["A>B: A=25"]]);
    });
  });

  describe("合算単位", () => {
    it("同じ分配で複数の軸から受け取った額は、1つの受取として再分配する", async () => {
      const { distributorSettings, evaluationWeights } = contextOf({
        [B]: percent("10", { [C]: "1" }),
      });
      distributorSettings.set(A, {
        distributionBasis: "FIXED_AMOUNT",
        distributionValueTicks: toTicks("10"),
        criterionWeights: [
          { evaluationCriterionId: "X", weight: 1n },
          { evaluationCriterionId: "Z", weight: 1n },
        ],
      });
      evaluationWeights.set("X", new Map([[B, 1n]]));
      evaluationWeights.set("Z", new Map([[B, 1n]]));
      const stages: string[] = [];

      for await (const stage of traverseDistributionTree(
        freshFrom(rootNodeOf(A, toTicks("20"))),
        { mode: "OWN_SHARE", unitTicks: toTicks("1") },
        async () => ({ distributorSettings, evaluationWeights }),
      )) {
        stages.push(describeStage(stage));
      }

      expect(stages).toEqual(["A: B=10", "A>B: C=1"]);
    });

    it("別経路で同じ人が受け取った額は、経路ごとに再分配する", async () => {
      const { depths } = await traverse(freshFrom(rootNodeOf(A, toTicks("20"))), {
        [A]: fixed("10", { [P]: "1", [Q]: "1" }),
        [P]: fixed("5", { [B]: "1" }),
        [Q]: fixed("5", { [B]: "1" }),
        [B]: percent("10", { [C]: "1" }),
      });

      // 経路ごとのBの受取5の10％は0.5で、最小単位1へ切り下げると枠0になる。
      expect(depths).toEqual([["A: P=5 Q=5"], ["A>P: B=5", "A>Q: B=5"]]);
    });
  });

  it("同じ深さは受取先キーの順、同じ人への別経路は経路の順で処理する", async () => {
    const { depths } = await traverse(freshFrom(rootNodeOf(A, toTicks("100"))), {
      [A]: percent("40", { [PENDING]: "1", [C]: "1", [B]: "1" }),
      [C]: fixed("4", { [D]: "1" }),
      [B]: fixed("4", { [E]: "1", [D]: "1" }),
      [D]: fixed("2", { [A]: "1" }),
      [E]: fixed("2", { [A]: "1" }),
    });

    expect(depths).toEqual([
      ["A: B=14 C=13 PENDING=13"],
      ["A>B: D=2 E=2", "A>C: D=4"],
      ["A>B>D: A=2", "A>C>D: A=2", "A>B>E: A=2"],
    ]);
  });

  it("読み出しが`null`を返したら、その深さを計算せずに止める", async () => {
    const { depths, requests } = await traverse(
      freshFrom(rootNodeOf(A, toTicks("100"))),
      {
        [A]: percent("30", { [B]: "1" }),
        [B]: percent("50", { [C]: "1" }),
      },
      { stopAtDepth: 1 },
    );

    expect(depths).toEqual([["A: B=30"]]);
    expect(requests.map(({ depth }) => depth)).toEqual([0, 1]);
  });

  describe("再開", () => {
    const settings = {
      [A]: percent("30", { [B]: "1", [C]: "1" }),
      [B]: fixed("10", { [D]: "1" }),
      [C]: fixed("10", { [E]: "1" }),
    };
    const root = rootNodeOf(A, toTicks("100"));
    const nodeB = childNodeOf(root, B, toTicks("15"));
    const nodeC = childNodeOf(root, C, toTicks("15"));
    const nodeD = childNodeOf(nodeB, D, toTicks("10"));
    const nodeE = childNodeOf(nodeC, E, toTicks("10"));

    it("根の分配の途中から、根の分配を計算し直し、確定済みの節をそのまま使う", async () => {
      const { stages, requests } = await traverse(
        { nodes: [root, nodeB], startedDistributors: new Set([root]) },
        settings,
      );

      expect(stages.map(describeStage)).toEqual(["A: B=15 C=15", "A>B: D=10", "A>C: E=10"]);
      expect(stages[0]!.children[0]).toBe(nodeB);
      expect(requests[0]!.receipts).toEqual([]);
    });

    it("確定済みの行を持つ最後の分配元から計算し、それより前の分配元は計算し直さない", async () => {
      const { stages, requests } = await traverse(
        {
          nodes: [nodeE, root, nodeD, nodeC, nodeB],
          startedDistributors: new Set([root, nodeB, nodeC]),
        },
        settings,
      );

      expect(stages.map(describeStage)).toEqual(["A>C: E=10"]);
      expect(stages[0]!.children[0]).toBe(nodeE);
      expect(
        requests.map(({ depth, distributors, receipts }) => ({
          depth,
          distributors: distributors.map(pathOf),
          receipts: receipts.map(pathOf),
        })),
      ).toEqual([
        { depth: 1, distributors: ["A>C"], receipts: ["A", "A>B", "A>C"] },
        {
          depth: 2,
          distributors: ["A>B>D", "A>C>E"],
          receipts: ["A", "A>B", "A>C", "A>B>D", "A>C>E"],
        },
      ]);
    });
  });
});
