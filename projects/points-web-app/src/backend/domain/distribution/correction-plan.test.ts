import { describe, expect, it } from "vite-plus/test";

import type { AutoDistributionMode } from "../evaluation-criteria/evaluation-criterion";
import { formatTicks, toTicks } from "../money/amount-ticks";
import type { DistributorSetting } from "./calculate-distribution";
import { plannedRowsOf, takeCommitUnit } from "./commit-units";
import {
  type CommittedOriginRow,
  type CorrectionPlan,
  type PlannedCorrectionRow,
  type PlannedRootCorrection,
  planCorrectionRows,
  type RecalculatedForest,
} from "./correction-plan";
import { traverseDistributionForest } from "./distribution-forest";
import { type DistributionNode, type DistributionStage, rootNodeOf } from "./distribution-tree";
import { recipientKeyOf } from "./recipient-key";

const [A, B, C, D, E] = ["a", "b", "c", "d", "e"].map((id) => `USER:${id}`) as [
  string,
  string,
  string,
  string,
  string,
];
const PENDING_POS = recipientKeyOf({
  type: "PROVIDER_ACCOUNT",
  provider: "github",
  providerAccountId: "1",
});
const PENDING_NEG = recipientKeyOf({
  type: "PROVIDER_USERNAME",
  provider: "github",
  providerUsername: "b",
});
const TRIGGER = "ctrg_x";

/**
 * 受取先キーを、テストで読みやすい名前にする。
 */
function nameOf(recipientKey: string): string {
  if (recipientKey === PENDING_POS) return "PENDING_POS";
  if (recipientKey === PENDING_NEG) return "PENDING_NEG";
  return recipientKey.replace("USER:", "").toUpperCase();
}

/**
 * 節を、根からの経路の名前（`A>B`）にする。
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
 * 固定額の設定を作る。
 */
function fixed(value: string, to: Record<string, string>): TestSetting {
  return { basis: "FIXED_AMOUNT", value, to };
}

/**
 * 割合の設定を作る。
 */
function percent(value: string, to: Record<string, string>): TestSetting {
  return { basis: "PERCENT", value, to };
}

/**
 * 根（受取先キー → 額）と設定から、元取引の結果全体を最小単位1で計算する。
 */
async function forestOf(
  roots: Record<string, string>,
  settings: Record<string, TestSetting>,
  mode: AutoDistributionMode = "OWN_SHARE",
): Promise<RecalculatedForest> {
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
  const rootNodes = Object.entries(roots).map(([key, amount]) => rootNodeOf(key, toTicks(amount)));
  const stages: DistributionStage[] = [];
  const forest = traverseDistributionForest(
    rootNodes.map((root) => ({ nodes: [root], startedDistributors: new Set() })),
    { mode, unitTicks: toTicks("1") },
    async () => ({ distributorSettings, evaluationWeights }),
  );
  for await (const stage of forest) stages.push(stage);
  return { mode, roots: rootNodes, stages };
}

/**
 * 元取引の結果全体を、初回の分配が確定した行にする。
 */
function initialRowsOf({ mode, roots, stages }: RecalculatedForest): CommittedOriginRow[] {
  const ids = new Map<DistributionNode, string>();
  const rows: CommittedOriginRow[] = [];
  const nextId = () => `row_${rows.length + 1}`;
  for (const root of roots) {
    const id = nextId();
    ids.set(root, id);
    rows.push({
      id,
      targetLedgerEntryId: id,
      previousLedgerEntryId: null,
      parentLedgerEntryId: null,
      entryType: "SUBSTITUTION_EVALUATION",
      recipientKey: root.recipientKey,
      deltaTicks: root.receivedTicks,
      correctionTriggerId: null,
      receivedAt: null,
    });
  }
  for (const row of stages.flatMap((stage) => plannedRowsOf(stage, mode))) {
    const id = nextId();
    if (row.child !== null) ids.set(row.child, id);
    rows.push({
      id,
      targetLedgerEntryId: id,
      previousLedgerEntryId: null,
      parentLedgerEntryId: ids.get(row.distributor)!,
      entryType: row.entryType,
      recipientKey: row.recipientKey,
      deltaTicks: row.deltaTicks,
      correctionTriggerId: null,
      receivedAt: null,
    });
  }
  return rows;
}

/**
 * 計画の行を、訂正の契機の行として確定した後の行を返す（呼び出し側の確定と同じ列の決め方）。
 */
function commitUnderTrigger(
  committed: readonly CommittedOriginRow[],
  plan: CorrectionPlan,
  roots: readonly PlannedRootCorrection[],
  rows: readonly PlannedCorrectionRow[],
): CommittedOriginRow[] {
  const result = [...committed];
  const columnsOf = (target: PlannedCorrectionRow["target"], id: string) => ({
    id,
    targetLedgerEntryId: target?.ledgerEntryId ?? id,
    previousLedgerEntryId: target?.lastLedgerEntryId ?? null,
    correctionTriggerId: TRIGGER,
    receivedAt: null,
  });
  for (const root of roots) {
    const id = `x_${result.length + 1}`;
    if (root.target === null) plan.targetIds.set(root.node, id);
    result.push({
      ...columnsOf(root.target, id),
      parentLedgerEntryId: null,
      entryType: "SUBSTITUTION_EVALUATION",
      recipientKey: root.recipientKey,
      deltaTicks: root.deltaTicks,
    });
  }
  for (const row of rows) {
    const id = `x_${result.length + 1}`;
    const parentLedgerEntryId = plan.targetIds.get(row.distributor)!;
    if (row.target === null && row.child !== null) plan.targetIds.set(row.child, id);
    result.push({
      ...columnsOf(row.target, id),
      parentLedgerEntryId,
      entryType: row.entryType,
      recipientKey: row.recipientKey,
      deltaTicks: row.deltaTicks,
    });
  }
  return result;
}

/**
 * 差額を、符号付きの金額の文字列にする。
 */
function signed(ticks: bigint): string {
  return ticks > 0n ? `+${formatTicks(ticks)}` : formatTicks(ticks);
}

/**
 * 計画を、根は`ROOT 受取先 差額`、分配の行は`分配元の経路 種別 [受取先] 差額`の文字列にする。
 * 新しい対象には` new`を付ける。
 */
function summaryOf(plan: CorrectionPlan) {
  const suffix = (target: unknown) => (target === null ? " new" : "");
  return {
    roots: plan.roots.map(
      ({ recipientKey, deltaTicks, target }) =>
        `ROOT ${nameOf(recipientKey)} ${signed(deltaTicks)}${suffix(target)}`,
    ),
    stages: plan.stages.map((rows) =>
      rows.map(({ distributor, entryType, recipientKey, deltaTicks, target }) => {
        const type = entryType.replace("DISTRIBUTION_", "");
        const recipient = entryType === "DISTRIBUTION_CREDIT" ? ` ${nameOf(recipientKey)}` : "";
        return `${pathOf(distributor)} ${type}${recipient} ${signed(deltaTicks)}${suffix(target)}`;
      }),
    ),
  };
}

/**
 * 旧結果の確定済みの行と、計算し直した新結果から、訂正の行の計画を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#元の分配時点の条件での再計算
 */
describe("訂正の行の計画", () => {
  it("新結果にない旧対象は0として取り消す（B15・C15 → B0・C30）", async () => {
    const committed = initialRowsOf(
      await forestOf({ [A]: "100" }, { [A]: fixed("30", { [B]: "100", [C]: "100" }) }),
    );
    const forest = await forestOf({ [A]: "100" }, { [A]: fixed("30", { [B]: "0", [C]: "100" }) });

    expect(
      summaryOf(planCorrectionRows(forest, { correctionTriggerId: TRIGGER, rows: committed })),
    ).toEqual({
      roots: ["ROOT A 0"],
      stages: [["A DEBIT 0", "A CREDIT C +15"], ["A CREDIT B -15"]],
    });
  });

  it("再分配を含む新結果全体と比べ、0の差額も書き、増えた額を再分配しない", async () => {
    const committed = initialRowsOf(
      await forestOf(
        { [A]: "100" },
        {
          [A]: fixed("30", { [B]: "100", [C]: "100" }),
          [B]: fixed("10", { [D]: "1" }),
          [C]: fixed("10", { [E]: "1" }),
        },
      ),
    );
    const forest = await forestOf(
      { [A]: "100" },
      {
        [A]: fixed("30", { [B]: "0", [C]: "100" }),
        [B]: fixed("10", { [D]: "1" }),
        [C]: fixed("10", { [E]: "1" }),
      },
    );

    // 最終的な保有者ごとに、B−5・D−10・C＋15・E0となる。
    expect(
      summaryOf(planCorrectionRows(forest, { correctionTriggerId: TRIGGER, rows: committed })),
    ).toEqual({
      roots: ["ROOT A 0"],
      stages: [
        ["A DEBIT 0", "A CREDIT C +15"],
        ["A>C DEBIT 0", "A>C CREDIT E 0"],
        ["A CREDIT B -15"],
        ["A>B DEBIT +10", "A>B CREDIT D -10"],
      ],
    });
  });

  it("元取引ごとに、当時の設定の新結果との差額を求める", async () => {
    const before = { [PENDING_POS]: "200", [PENDING_NEG]: "-100", [C]: "100" };
    const after = { [B]: "100", [C]: "100" };
    const plansOf = async (root: string, rate: string) => {
      const committed = initialRowsOf(
        await forestOf({ [A]: root }, { [A]: percent(rate, before) }),
      );
      const forest = await forestOf({ [A]: root }, { [A]: percent(rate, after) });
      return summaryOf(
        planCorrectionRows(forest, { correctionTriggerId: TRIGGER, rows: committed }),
      ).stages;
    };

    // 9月1日分はB−5・C＋5、9月10日分はB−10・C＋10となる。
    expect(await plansOf("100", "30")).toEqual([
      ["A DEBIT 0", "A CREDIT B +15 new", "A CREDIT C +5"],
      ["A CREDIT PENDING_POS -20"],
    ]);
    expect(await plansOf("120", "50")).toEqual([
      ["A DEBIT 0", "A CREDIT B +30 new", "A CREDIT C +10"],
      ["A CREDIT PENDING_POS -40"],
    ]);
  });

  it("成立から不成立へ変わると、引き落としを0にし、不成立の対象を新しく作る", async () => {
    const established = { [A]: fixed("30", { [B]: "1", [C]: "1" }) };
    const notEstablished = { [A]: fixed("30", { [B]: "1", [C]: "1000" }) };
    const plan = async (from: Record<string, TestSetting>, to: Record<string, TestSetting>) => {
      const committed = initialRowsOf(await forestOf({ [A]: "100" }, from));
      const forest = await forestOf({ [A]: "100" }, to);
      return summaryOf(
        planCorrectionRows(forest, { correctionTriggerId: TRIGGER, rows: committed }),
      ).stages;
    };

    expect(await plan(established, notEstablished)).toEqual([
      ["A NOT_ESTABLISHED -30 new"],
      ["A DEBIT +30", "A CREDIT B -15", "A CREDIT C -15"],
    ]);
    expect(await plan(notEstablished, established)).toEqual([
      ["A DEBIT -30 new", "A CREDIT B +15 new", "A CREDIT C +15 new"],
      ["A NOT_ESTABLISHED +30"],
    ]);
  });

  it("新しい経路の分配は、新しい対象にする", async () => {
    const committed = initialRowsOf(
      await forestOf({ [A]: "100" }, { [A]: fixed("30", { [B]: "1", [C]: "1" }) }),
    );
    const forest = await forestOf(
      { [A]: "100" },
      { [A]: fixed("30", { [B]: "1", [C]: "1" }), [B]: fixed("10", { [D]: "1" }) },
    );

    expect(
      summaryOf(planCorrectionRows(forest, { correctionTriggerId: TRIGGER, rows: committed }))
        .stages,
    ).toEqual([
      ["A DEBIT 0", "A CREDIT B 0", "A CREDIT C 0"],
      ["A>B DEBIT -10 new", "A>B CREDIT D +10 new"],
    ]);
  });

  it("代用評価の組の根は、新しい根の後に、旧結果にだけある根を0にする", async () => {
    const committed = initialRowsOf(await forestOf({ [A]: "50", [B]: "20" }, {}));
    const forest = await forestOf({ [A]: "30", [C]: "10" }, {});

    expect(
      summaryOf(planCorrectionRows(forest, { correctionTriggerId: TRIGGER, rows: committed })),
    ).toEqual({
      roots: ["ROOT A -20", "ROOT C +10 new", "ROOT B -20"],
      stages: [],
    });
  });

  it("旧結果の額は、訂正差額を含み、同じ契機の行を除いた合計とする", async () => {
    const committed = initialRowsOf(
      await forestOf({ [A]: "100" }, { [A]: fixed("30", { [B]: "1", [C]: "1" }) }),
    );
    const debit = committed.find((row) => row.entryType === "DISTRIBUTION_DEBIT")!;
    const creditB = committed.find((row) => row.recipientKey === B)!;
    const correctedB: CommittedOriginRow = {
      ...creditB,
      id: "earlier_correction",
      targetLedgerEntryId: creditB.id,
      previousLedgerEntryId: creditB.id,
      deltaTicks: toTicks("-5"),
      correctionTriggerId: "ctrg_earlier",
      receivedAt: null,
    };
    const forest = await forestOf({ [A]: "100" }, { [A]: fixed("30", { [B]: "1", [C]: "1" }) });

    const plan = planCorrectionRows(forest, {
      correctionTriggerId: TRIGGER,
      rows: [...committed, correctedB],
    });

    expect(summaryOf(plan).stages).toEqual([["A DEBIT 0", "A CREDIT B +5", "A CREDIT C 0"]]);
    expect(plan.stages[0]!.slice(0, 2).map(({ target }) => target)).toEqual([
      { ledgerEntryId: debit.id, lastLedgerEntryId: debit.id },
      { ledgerEntryId: creditB.id, lastLedgerEntryId: "earlier_correction" },
    ]);
  });

  it("同じ契機の行がある対象は確定済みとして除き、続きの対象だけを返す", async () => {
    const before = { [A]: percent("30", { [PENDING_POS]: "200", [C]: "100" }) };
    const after = {
      [A]: percent("30", { [B]: "100", [C]: "100" }),
      [B]: fixed("10", { [D]: "1" }),
    };
    const committed = initialRowsOf(await forestOf({ [A]: "100" }, before));
    const forest = await forestOf({ [A]: "100" }, after);
    const first = planCorrectionRows(forest, { correctionTriggerId: TRIGGER, rows: committed });
    // 1回目に、根と、Aの分配の行（新しいBの対象を含む）を確定する。
    const afterFirst = commitUnderTrigger(committed, first, first.roots, first.stages[0]!);
    const newTargetB = afterFirst.find((row) => row.recipientKey === B)!;

    const second = planCorrectionRows(forest, { correctionTriggerId: TRIGGER, rows: afterFirst });

    expect(summaryOf(second)).toEqual({
      roots: [],
      stages: [["A>B DEBIT -10 new", "A>B CREDIT D +10 new"], ["A CREDIT PENDING_POS -20"]],
    });
    expect(second.targetIds.get(second.stages[0]![0]!.distributor)).toBe(newTargetB.id);

    const afterAll = commitUnderTrigger(afterFirst, second, [], second.stages.flat());
    expect(
      summaryOf(planCorrectionRows(forest, { correctionTriggerId: TRIGGER, rows: afterAll })),
    ).toEqual({
      roots: [],
      stages: [],
    });
  });

  it("同じ経路の旧対象が一人にまとまったら、受領が最も前の対象を残し、他は部分木ごと0にする", async () => {
    // 先の受領で本人として再分配した対象（K）が、後の受領でBと同じ本人に統合された場合を表す。
    const K = "USER:k";
    const committed = initialRowsOf(
      await forestOf(
        { [A]: "100" },
        {
          [A]: fixed("30", { [B]: "100", [K]: "100" }),
          [B]: fixed("10", { [D]: "1" }),
          [K]: fixed("10", { [E]: "1" }),
        },
      ),
    );
    const merged = committed.map((row) => ({
      ...row,
      recipientKey: row.recipientKey === K ? B : row.recipientKey,
      receivedAt: row.recipientKey === K ? 50 : 10,
    }));
    const forest = await forestOf(
      { [A]: "100" },
      { [A]: fixed("30", { [B]: "200" }), [B]: fixed("10", { [D]: "1" }) },
    );

    const plan = planCorrectionRows(forest, { correctionTriggerId: TRIGGER, rows: merged });

    expect(summaryOf(plan)).toEqual({
      roots: ["ROOT A 0"],
      stages: [
        ["A DEBIT 0", "A CREDIT B +15"],
        ["A>B DEBIT 0", "A>B CREDIT D 0"],
        ["A CREDIT B -15"],
        ["A>B DEBIT +10", "A>B CREDIT E -10"],
      ],
    });
    const kept = plan.stages[0]![1]!.target!.ledgerEntryId;
    expect(merged.find(({ id }) => id === kept)!.receivedAt).toBe(10);
  });

  it("受領の時刻が同じ旧対象がまとまったら、初回行のIDが小さい対象を残す", async () => {
    const committed = initialRowsOf(
      await forestOf({ [PENDING_POS]: "50", [PENDING_NEG]: "20" }, {}),
    );
    const merged = committed.map((row) => ({ ...row, recipientKey: B, receivedAt: 50 }));
    const forest = await forestOf({ [B]: "70" }, {});

    const plan = planCorrectionRows(forest, { correctionTriggerId: TRIGGER, rows: merged });

    expect(summaryOf(plan).roots).toEqual(["ROOT B +20", "ROOT B -20"]);
    expect(plan.roots.map(({ target }) => target!.ledgerEntryId)).toEqual(["row_1", "row_2"]);
  });

  it("受取1,001件の分配は、引き落としと受取1,000件を最初の回にして分けられる", async () => {
    const recipients = Object.fromEntries(
      Array.from({ length: 1_001 }, (_, index) => [`USER:r${String(index).padStart(4, "0")}`, "1"]),
    );
    const committed = initialRowsOf(await forestOf({ [A]: "2000" }, {}));
    const forest = await forestOf({ [A]: "2000" }, { [A]: fixed("1001", recipients) });

    const plan = planCorrectionRows(forest, { correctionTriggerId: TRIGGER, rows: committed });
    const { rows, rest } = takeCommitUnit(plan.stages);

    expect(plan.stages).toHaveLength(1);
    expect(rows).toHaveLength(1_001);
    expect(rows[0]!.entryType).toBe("DISTRIBUTION_DEBIT");
    expect(rest).toEqual([[expect.objectContaining({ entryType: "DISTRIBUTION_CREDIT" })]]);
  });
});
