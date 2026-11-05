import { describe, expect, it } from "vite-plus/test";

import type { AutoDistributionMode } from "../evaluation-criteria/evaluation-criterion";
import { formatTicks, toTicks } from "../money/amount-ticks";
import {
  calculateDistribution,
  type DistributorSetting,
  type EvaluationWeights,
} from "./calculate-distribution";
import {
  type CommittedDistributionRow,
  type DistributionProgress,
  matchesCommittedRows,
  plannedRowsOf,
  type PlannedDistributionRow,
  rebuildDistributionProgress,
  takeCommitUnit,
  uncommittedRowsOf,
} from "./commit-units";
import { COMMIT_UNIT_RECEIPT_STAGE_LIMIT } from "./distribution-limits";
import {
  childNodeOf,
  type DistributionNode,
  type DistributionStage,
  rootNodeOf,
  traverseDistributionTree,
} from "./distribution-tree";
import { recipientKeyOf } from "./recipient-key";

const [A, B, C, D, E] = ["a", "b", "c", "d", "e"].map((id) => `USER:${id}`) as [
  string,
  string,
  string,
  string,
  string,
];
const ROOT_ROW = { ledgerEntryId: "ledger_root", recipientKey: A, receivedTicks: toTicks("100") };

/**
 * 1つの評価軸だけを計算元にする設定を作る。
 */
function settingOf(
  distributionBasis: DistributorSetting["distributionBasis"],
  value: string,
  evaluationCriterionId = "X",
): DistributorSetting {
  return {
    distributionBasis,
    distributionValueTicks: toTicks(value),
    criterionWeights: [{ evaluationCriterionId, weight: 1n }],
  };
}

/**
 * 1つの評価軸の、受取先キー → 評価の正負合算（金額の文字列）から重みを作る。
 */
function weightsOf(byRecipient: Record<string, string>, evaluationCriterionId = "X") {
  return new Map([
    [
      evaluationCriterionId,
      new Map(Object.entries(byRecipient).map(([key, amount]) => [key, toTicks(amount)])),
    ],
  ]);
}

/**
 * 節の受取人の1回の分配を、最小単位1で計算して段階にする。
 */
function stageOf(
  distributor: DistributionNode,
  setting: DistributorSetting,
  evaluationWeights: EvaluationWeights,
  unit = "1",
): DistributionStage {
  const result = calculateDistribution({
    sourceRecipientKey: distributor.recipientKey,
    receivedTicks: distributor.receivedTicks,
    unitTicks: toTicks(unit),
    setting,
    evaluationWeights,
  });
  if (result.status === "NOT_STARTED") throw new Error("The distribution did not start.");
  const children =
    result.status === "ESTABLISHED"
      ? result.allocations.map(({ recipientKey, ticks }) =>
          childNodeOf(distributor, recipientKey, ticks),
        )
      : [];
  return { distributor, result, children };
}

/**
 * 分配元から、指定した人数の他者へ1ずつ配る成立した段階を作る。
 */
function wideStageOf(distributor: DistributionNode, count: number): DistributionStage {
  const allocations = Array.from({ length: count }, (_, index) => ({
    recipientKey: `USER:u${String(index).padStart(5, "0")}`,
    ticks: toTicks("1"),
  }));
  return {
    distributor,
    result: {
      status: "ESTABLISHED",
      frameTicks: toTicks(String(count)),
      selfTicks: 0n,
      allocations,
    },
    children: allocations.map(({ recipientKey, ticks }) =>
      childNodeOf(distributor, recipientKey, ticks),
    ),
  };
}

/**
 * 根の受取と行から、受取先ごとの残高と待ち額（金額の文字列）を求める。
 */
function holdingsOf(
  root: DistributionNode,
  rows: readonly { recipientKey: string; deltaTicks: bigint }[],
) {
  const holdings = new Map([[root.recipientKey, root.receivedTicks]]);
  for (const { recipientKey, deltaTicks } of rows) {
    holdings.set(recipientKey, (holdings.get(recipientKey) ?? 0n) + deltaTicks);
  }
  return Object.fromEntries([...holdings].map(([key, ticks]) => [key, formatTicks(ticks)]));
}

/**
 * 行を、`種別 受取先 額`の形の文字列にする。
 */
function describeRow({
  entryType,
  recipientKey,
  deltaTicks,
}: Pick<PlannedDistributionRow, "entryType" | "recipientKey" | "deltaTicks">): string {
  return `${entryType} ${recipientKey} ${formatTicks(deltaTicks)}`;
}

/**
 * 行のうち、受取段階（`DISTRIBUTION_CREDIT`）の数を数える。
 */
function countCredits(rows: readonly PlannedDistributionRow[]): number {
  return rows.filter(({ entryType }) => entryType === "DISTRIBUTION_CREDIT").length;
}

/**
 * 行を確定したものとして、エンジンと同じく行IDを決めて確定済みの行へ足す。
 * 親の行IDは分配元の節の行IDとし、受取の行は子の節に行IDを登録する。
 */
function commit(
  rows: readonly PlannedDistributionRow[],
  progress: DistributionProgress,
  committed: CommittedDistributionRow[],
) {
  for (const row of rows) {
    const id = `ledger_${committed.length}`;
    committed.push({
      id,
      parentLedgerEntryId: progress.ledgerEntryIds.get(row.distributor)!,
      entryType: row.entryType,
      recipientKey: row.recipientKey,
      deltaTicks: row.deltaTicks,
    });
    if (row.child !== null) progress.ledgerEntryIds.set(row.child, id);
  }
}

/**
 * 段階を増減履歴の行にする規則を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配方式
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#合算単位と端数
 */
describe("段階の行", () => {
  const root = rootNodeOf(A, toTicks("100"));
  const destinationB = recipientKeyOf({ type: "URL", profileUrls: ["https://github.com/b"] });

  it.each<[AutoDistributionMode, string[], Record<string, string>]>([
    [
      "OWN_SHARE",
      [
        `DISTRIBUTION_DEBIT ${A} -30`,
        `DISTRIBUTION_CREDIT ${C} 12`,
        `DISTRIBUTION_CREDIT ${destinationB} 18`,
      ],
      { [A]: "70", [C]: "12", [destinationB]: "18" },
    ],
    [
      "ADDITIONAL_ISSUANCE",
      [`DISTRIBUTION_CREDIT ${C} 12`, `DISTRIBUTION_CREDIT ${destinationB} 18`],
      { [A]: "100", [C]: "12", [destinationB]: "18" },
    ],
  ])("%s では、Y100の30％をB宛て18・Cさん12へ配る", (mode, rows, holdings) => {
    const stage = stageOf(
      root,
      settingOf("PERCENT", "30"),
      weightsOf({ [A]: "0", [destinationB]: "60", [C]: "40" }),
    );

    const planned = plannedRowsOf(stage, mode);

    expect(planned.map(describeRow)).toEqual(rows);
    expect(holdingsOf(root, planned)).toEqual(holdings);
  });

  it("受取の行は、受け取った子の節を持つ", () => {
    const stage = stageOf(root, settingOf("PERCENT", "30"), weightsOf({ [B]: "1", [C]: "1" }));

    expect(plannedRowsOf(stage, "OWN_SHARE").map(({ child }) => child)).toEqual([
      null,
      ...stage.children,
    ]);
  });

  it("取り分方式の引き落としは、本人への割当を除いた他者への配分の合計にする", () => {
    const stage = stageOf(root, settingOf("PERCENT", "30"), weightsOf({ [A]: "50", [B]: "50" }));

    expect(plannedRowsOf(stage, "OWN_SHARE").map(describeRow)).toEqual([
      `DISTRIBUTION_DEBIT ${A} -15`,
      `DISTRIBUTION_CREDIT ${B} 15`,
    ]);
  });

  it("単位0.05で1.05の30％を配ると、取り分方式で本人に0.75を残す", () => {
    const origin = rootNodeOf(A, toTicks("1.05"));
    const stage = stageOf(origin, settingOf("PERCENT", "30"), weightsOf({ [B]: "1" }), "0.05");

    expect(holdingsOf(origin, plannedRowsOf(stage, "OWN_SHARE"))).toEqual({
      [A]: "0.75",
      [B]: "0.3",
    });
  });

  it.each<[AutoDistributionMode, string, string]>([
    ["OWN_SHARE", "-30", "70"],
    ["ADDITIONAL_ISSUANCE", "0", "100"],
  ])("%s の不成立は、枠を%sにした1行にし、本人に%sを残す", (mode, delta, held) => {
    const stage = stageOf(root, settingOf("PERCENT", "30"), weightsOf({ [B]: "1", [C]: "999" }));

    const planned = plannedRowsOf(stage, mode);

    expect(planned.map(describeRow)).toEqual([`DISTRIBUTION_NOT_ESTABLISHED ${A} ${delta}`]);
    expect(holdingsOf(root, planned)).toEqual({ [A]: held });
  });

  it.each([
    ["9月1日のY100・30％分配", "100", "30", { [A]: "70", [C]: "10", positive: "20" }],
    ["9月10日のY120・50％分配", "120", "50", { [A]: "60", [C]: "20", positive: "40" }],
  ])("帰属統合前の%sは、別宛先の重み0と200・Cさん100で配る", (_, received, percent, holdings) => {
    const negativeDestination = recipientKeyOf({
      type: "PROVIDER_USERNAME",
      provider: "github",
      providerUsername: "b",
    });
    const positiveDestination = recipientKeyOf({
      type: "PROVIDER_ACCOUNT",
      provider: "github",
      providerAccountId: "1",
    });
    const origin = rootNodeOf(A, toTicks(received));
    const stage = stageOf(
      origin,
      settingOf("PERCENT", percent),
      weightsOf({ [C]: "100", [negativeDestination]: "-100", [positiveDestination]: "200" }),
    );

    expect(holdingsOf(origin, plannedRowsOf(stage, "OWN_SHARE"))).toEqual({
      [A]: holdings[A],
      [C]: holdings[C],
      [positiveDestination]: holdings.positive,
    });
  });

  it("固定額10の再分配では、B5・D10・C5・E10が残る", async () => {
    const settings = new Map([
      [A, settingOf("FIXED_AMOUNT", "30", "A-axis")],
      [B, settingOf("FIXED_AMOUNT", "10", "B-axis")],
      [C, settingOf("FIXED_AMOUNT", "10", "C-axis")],
    ]);
    const negativeDestination = recipientKeyOf({
      type: "PROVIDER_USERNAME",
      provider: "github",
      providerUsername: "b",
    });
    const evaluationWeights = new Map([
      ...weightsOf({ [B]: "100", [negativeDestination]: "-100", [C]: "100" }, "A-axis"),
      ...weightsOf({ [D]: "1" }, "B-axis"),
      ...weightsOf({ [E]: "1" }, "C-axis"),
    ]);
    const origin = rootNodeOf(A, toTicks("30"));
    const rows: PlannedDistributionRow[] = [];

    for await (const stage of traverseDistributionTree(
      { nodes: [origin], startedDistributors: new Set() },
      { mode: "OWN_SHARE", unitTicks: toTicks("1") },
      async () => ({ distributorSettings: settings, evaluationWeights }),
    )) {
      rows.push(...plannedRowsOf(stage, "OWN_SHARE"));
    }

    expect(holdingsOf(origin, rows)).toEqual({
      [A]: "0",
      [B]: "5",
      [C]: "5",
      [D]: "10",
      [E]: "10",
    });
  });
});

/**
 * 確定済みの行からの組み直しと、確定済みの行との照合を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
describe("確定済みの行", () => {
  /**
   * 節を、根からの受取先キーの並びにする。
   */
  const pathOf = (node: DistributionNode): string =>
    node.parent === null ? node.recipientKey : `${pathOf(node.parent)}>${node.recipientKey}`;

  it("親より先に並んだ行も、根から親子をたどって節と行IDに組み直す", () => {
    const progress = rebuildDistributionProgress(ROOT_ROW, [
      { id: "l_d", parentLedgerEntryId: "l_b", ...credit(D, "10") },
      { id: "l_b_debit", parentLedgerEntryId: "l_b", ...debit("DISTRIBUTION_DEBIT", B, "-10") },
      { id: "l_b", parentLedgerEntryId: "ledger_root", ...credit(B, "15") },
      { id: "l_c", parentLedgerEntryId: "ledger_root", ...credit(C, "15") },
      { id: "l_a", parentLedgerEntryId: "ledger_root", ...debit("DISTRIBUTION_DEBIT", A, "-30") },
      {
        id: "l_c_ne",
        parentLedgerEntryId: "l_c",
        ...debit("DISTRIBUTION_NOT_ESTABLISHED", C, "-10"),
      },
    ]);

    expect(
      progress.nodes.map((node) => [
        pathOf(node),
        formatTicks(node.receivedTicks),
        progress.ledgerEntryIds.get(node),
      ]),
    ).toEqual([
      [A, "100", "ledger_root"],
      [`${A}>${B}`, "15", "l_b"],
      [`${A}>${C}`, "15", "l_c"],
      [`${A}>${B}>${D}`, "10", "l_d"],
    ]);
    expect([...progress.startedDistributors].map(pathOf)).toEqual([A, `${A}>${B}`, `${A}>${C}`]);
  });

  it("確定済みの行を除き、行が残らない段階を除く", () => {
    const progress = rebuildDistributionProgress(ROOT_ROW, [
      { id: "l_a", parentLedgerEntryId: "ledger_root", ...debit("DISTRIBUTION_DEBIT", A, "-30") },
      { id: "l_b", parentLedgerEntryId: "ledger_root", ...credit(B, "15") },
      { id: "l_c", parentLedgerEntryId: "ledger_root", ...credit(C, "15") },
      { id: "l_b_debit", parentLedgerEntryId: "l_b", ...debit("DISTRIBUTION_DEBIT", B, "-10") },
    ]);
    const [root, nodeB, nodeC] = progress.nodes as [
      DistributionNode,
      DistributionNode,
      DistributionNode,
    ];
    const stages = [
      stageOf(root, settingOf("PERCENT", "30"), weightsOf({ [B]: "1", [C]: "1" })),
      stageOf(nodeB, settingOf("FIXED_AMOUNT", "10"), weightsOf({ [D]: "1" })),
      stageOf(nodeC, settingOf("FIXED_AMOUNT", "10"), weightsOf({ [D]: "1" })),
    ];

    const uncommitted = uncommittedRowsOf(stages, "OWN_SHARE", progress);

    expect(uncommitted.map((rows) => rows.map(describeRow))).toEqual([
      [`DISTRIBUTION_CREDIT ${D} 10`],
      [`DISTRIBUTION_DEBIT ${C} -10`, `DISTRIBUTION_CREDIT ${D} 10`],
    ]);
  });

  it("同じ受取先への行でも、分配元の行が違えば別の行として照らす", () => {
    const progress = rebuildDistributionProgress(ROOT_ROW, [
      { id: "l_b", parentLedgerEntryId: "ledger_root", ...credit(B, "15") },
      { id: "l_c", parentLedgerEntryId: "ledger_root", ...credit(C, "15") },
      { id: "l_d", parentLedgerEntryId: "l_b", ...credit(D, "10") },
    ]);
    const nodeC = progress.nodes[2]!;

    const uncommitted = uncommittedRowsOf(
      [stageOf(nodeC, settingOf("FIXED_AMOUNT", "10"), weightsOf({ [D]: "1" }))],
      "OWN_SHARE",
      progress,
    );

    expect(uncommitted.map((rows) => rows.map(describeRow))).toEqual([
      [`DISTRIBUTION_DEBIT ${C} -10`, `DISTRIBUTION_CREDIT ${D} 10`],
    ]);
  });

  describe("再開で計算し直した段階と確定済みの行の照合", () => {
    // 根Aの分配を、引き落としとBへの受取まで確定し、Cへの受取を残したところで止めた。
    const progress = rebuildDistributionProgress(ROOT_ROW, [
      { id: "l_a", parentLedgerEntryId: "ledger_root", ...debit("DISTRIBUTION_DEBIT", A, "-30") },
      { id: "l_b", parentLedgerEntryId: "ledger_root", ...credit(B, "15") },
    ]);
    const [root, nodeB] = progress.nodes as [DistributionNode, DistributionNode];

    it("確定済みの行がすべて同じ額で段階にあれば一致とし、まだ確定していない行は問わない", () => {
      const stage = stageOf(root, settingOf("PERCENT", "30"), weightsOf({ [B]: "1", [C]: "1" }));

      expect(matchesCommittedRows(root, stage, "OWN_SHARE", progress)).toBe(true);
    });

    it.each([
      ["確定済みの受取の額が変わる", weightsOf({ [B]: "1", [C]: "2" })],
      ["受取先が増え、引き落としの額が変わる", weightsOf({ [B]: "1", [C]: "1", [D]: "1" })],
      ["不成立に変わる", weightsOf({ [B]: "1", [C]: "999" })],
    ])("%s段階は、食い違いとする", (_, evaluationWeights) => {
      const stage = stageOf(root, settingOf("PERCENT", "30"), evaluationWeights);

      expect(matchesCommittedRows(root, stage, "OWN_SHARE", progress)).toBe(false);
    });

    it("分配を始めなくなり、別の分配元の段階が先に返るか、段階が返らなければ、食い違いとする", () => {
      const stageOfB = stageOf(nodeB, settingOf("FIXED_AMOUNT", "10"), weightsOf({ [D]: "1" }));

      expect(matchesCommittedRows(root, stageOfB, "OWN_SHARE", progress)).toBe(false);
      expect(matchesCommittedRows(root, null, "OWN_SHARE", progress)).toBe(false);
    });
  });

  describe("確定と再開を繰り返す", () => {
    const settings = new Map([
      [A, settingOf("PERCENT", "30", "A-axis")],
      [B, settingOf("FIXED_AMOUNT", "10", "B-axis")],
      [C, settingOf("FIXED_AMOUNT", "10", "C-axis")],
      [D, settingOf("PERCENT", "100", "D-axis")],
      [E, settingOf("FIXED_AMOUNT", "5", "E-axis")],
    ]);
    const evaluationWeights = new Map([
      ...weightsOf({ [B]: "1", [C]: "1" }, "A-axis"),
      ...weightsOf({ [D]: "1" }, "B-axis"),
      ...weightsOf({ [E]: "1" }, "C-axis"),
      ...weightsOf({ [B]: "1", [C]: "999" }, "D-axis"),
      ...weightsOf({ [A]: "1" }, "E-axis"),
    ]);

    /**
     * 確定済みの行から組み直して走査し、未確定の行を段階ごとに返す。
     * `stageLimit`を渡すと、未確定の行がある段階をその数だけ集めたところで走査をやめる。
     */
    async function uncommittedStages(
      mode: AutoDistributionMode,
      committed: readonly CommittedDistributionRow[],
      stageLimit = Number.POSITIVE_INFINITY,
    ) {
      const progress = rebuildDistributionProgress(ROOT_ROW, committed);
      const rows: PlannedDistributionRow[][] = [];
      for await (const stage of traverseDistributionTree(
        progress,
        { mode, unitTicks: toTicks("1") },
        async () => ({ distributorSettings: settings, evaluationWeights }),
      )) {
        rows.push(...uncommittedRowsOf([stage], mode, progress));
        if (rows.length >= stageLimit) break;
      }
      return { progress, rows };
    }

    // EからAへ戻る循環を含め、取り分方式はAが減った額で続け、追加発行方式はAで止める。
    it.each<[AutoDistributionMode, string[]]>([
      [
        "OWN_SHARE",
        [
          `DISTRIBUTION_DEBIT ${A} -30`,
          `DISTRIBUTION_CREDIT ${B} 15`,
          `DISTRIBUTION_CREDIT ${C} 15`,
          `DISTRIBUTION_DEBIT ${B} -10`,
          `DISTRIBUTION_CREDIT ${D} 10`,
          `DISTRIBUTION_DEBIT ${C} -10`,
          `DISTRIBUTION_CREDIT ${E} 10`,
          `DISTRIBUTION_NOT_ESTABLISHED ${D} -10`,
          `DISTRIBUTION_DEBIT ${E} -5`,
          `DISTRIBUTION_CREDIT ${A} 5`,
          `DISTRIBUTION_NOT_ESTABLISHED ${A} -1`,
        ],
      ],
      [
        "ADDITIONAL_ISSUANCE",
        [
          `DISTRIBUTION_CREDIT ${B} 15`,
          `DISTRIBUTION_CREDIT ${C} 15`,
          `DISTRIBUTION_CREDIT ${D} 10`,
          `DISTRIBUTION_CREDIT ${E} 10`,
          `DISTRIBUTION_NOT_ESTABLISHED ${D} 0`,
          `DISTRIBUTION_CREDIT ${A} 5`,
        ],
      ],
    ])(
      "%s で1段階ずつ確定して組み直しても、一度に確定した場合と同じ行を1回ずつ確定する",
      async (mode, expected) => {
        const atOnce: CommittedDistributionRow[] = [];
        const all = await uncommittedStages(mode, atOnce);
        commit(all.rows.flat(), all.progress, atOnce);
        const stepByStep: CommittedDistributionRow[] = [];
        for (;;) {
          const { progress, rows } = await uncommittedStages(mode, stepByStep, 1);
          if (rows.length === 0) break;
          commit(rows[0]!, progress, stepByStep);
        }

        expect(stepByStep).toEqual(atOnce);
        expect(atOnce.map(describeRow)).toEqual(expected);
      },
    );
  });
});

/**
 * 1回の確定の切り出しを確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
describe("確定の単位", () => {
  const root = rootNodeOf(A, toTicks("100"));
  const nodeB = childNodeOf(root, B, toTicks("15"));
  const nodeC = childNodeOf(root, C, toTicks("15"));
  const stageA = stageOf(root, settingOf("PERCENT", "30"), weightsOf({ [B]: "1", [C]: "1" }));
  const stageB = stageOf(nodeB, settingOf("FIXED_AMOUNT", "10"), weightsOf({ [D]: "1" }));

  /**
   * 段階を、取り分方式の段階ごとの行にする。
   */
  const rowsOf = (stages: readonly DistributionStage[]) =>
    stages.map((stage) => plannedRowsOf(stage, "OWN_SHARE"));

  it("受取段階の合計が上限以下なら、全段階を1回で確定する", () => {
    const stages = rowsOf([stageA, stageB]);

    expect(takeCommitUnit(stages)).toEqual({ rows: stages.flat(), rest: [] });
  });

  it("1つの分配は回をまたがず、上限を超える段階は次の回にする", () => {
    const stages = rowsOf([wideStageOf(root, 600), wideStageOf(nodeB, 500)]);

    const { rows, rest } = takeCommitUnit(stages);

    expect(countCredits(rows)).toBe(600);
    expect(rest).toEqual([stages[1]]);
  });

  it("引き落とし・不成立の行は受取段階に数えない", () => {
    const notEstablished = stageOf(
      nodeC,
      settingOf("PERCENT", "100"),
      weightsOf({ [D]: "1", [E]: "999" }),
    );
    const stages = rowsOf([wideStageOf(root, COMMIT_UNIT_RECEIPT_STAGE_LIMIT), notEstablished]);

    expect(takeCommitUnit(stages)).toEqual({ rows: stages.flat(), rest: [] });
  });

  it("1つの分配だけで上限を超えるなら受取の行を回に分け、引き落としの行は最初の回に入れる", () => {
    const stages = rowsOf([wideStageOf(root, 1_001)]);

    const first = takeCommitUnit(stages);
    const second = takeCommitUnit(first.rest);

    expect(first.rows[0]!.entryType).toBe("DISTRIBUTION_DEBIT");
    expect(first.rows).toHaveLength(1_001);
    expect(countCredits(first.rows)).toBe(1_000);
    expect(second.rows.map(describeRow)).toEqual(["DISTRIBUTION_CREDIT USER:u01000 1"]);
    expect(second.rest).toEqual([]);
  });

  it("同じ回に入れる根の数を受取段階に足し、収まらない分配は分けずに次の回にする", () => {
    const stages = rowsOf([wideStageOf(root, 600), wideStageOf(nodeB, 500)]);

    const fitting = takeCommitUnit(stages, 400);
    const overflowing = takeCommitUnit(stages, 401);

    expect(countCredits(fitting.rows)).toBe(600);
    expect(fitting.rest).toEqual([stages[1]]);
    expect(overflowing).toEqual({ rows: [], rest: stages });
  });

  it("上限を超える分配の前に別の段階があれば、その段階だけを先に確定する", () => {
    const stages = rowsOf([stageB, wideStageOf(nodeC, 1_001)]);

    const first = takeCommitUnit(stages);
    const second = takeCommitUnit(first.rest);

    expect(first.rows).toEqual(stages[0]);
    expect(countCredits(second.rows)).toBe(1_000);
    expect(countCredits(second.rest.flat())).toBe(1);
  });

  it("1,001件の受取の分配を確定の途中で止めて組み直すと、残りの1件だけを次の回で確定する", async () => {
    const weights = new Map([
      [
        "X",
        new Map(
          Array.from({ length: 1_001 }, (_, index) => [
            `USER:u${String(index).padStart(5, "0")}`,
            1n,
          ]),
        ),
      ],
    ]);
    const traverseFrom = async (committed: readonly CommittedDistributionRow[]) => {
      const progress = rebuildDistributionProgress(
        { ...ROOT_ROW, receivedTicks: toTicks("2000") },
        committed,
      );
      const stages: DistributionStage[] = [];
      for await (const stage of traverseDistributionTree(
        progress,
        { mode: "OWN_SHARE", unitTicks: toTicks("1") },
        async () => ({
          distributorSettings: new Map([[A, settingOf("FIXED_AMOUNT", "1001")]]),
          evaluationWeights: weights,
        }),
      )) {
        stages.push(stage);
      }
      return { progress, rows: uncommittedRowsOf(stages, "OWN_SHARE", progress) };
    };
    const committed: CommittedDistributionRow[] = [];

    const first = await traverseFrom(committed);
    commit(takeCommitUnit(first.rows).rows, first.progress, committed);
    const second = await traverseFrom(committed);
    commit(takeCommitUnit(second.rows).rows, second.progress, committed);
    const third = await traverseFrom(committed);

    expect(committed).toHaveLength(1_002);
    expect(second.rows.flat().map(describeRow)).toEqual(["DISTRIBUTION_CREDIT USER:u01000 1"]);
    expect(third.rows).toEqual([]);
    expect(committed.reduce((sum, { deltaTicks }) => sum + deltaTicks, 0n)).toBe(0n);
  });
});

// --------------------------------------------------

/**
 * 受取の行の、種別・受取先キー・額を作る。
 */
function credit(recipientKey: string, amount: string) {
  return {
    entryType: "DISTRIBUTION_CREDIT" as const,
    recipientKey,
    deltaTicks: toTicks(amount),
  };
}

/**
 * 引き落とし・不成立の行の、種別・受取先キー・額を作る。
 */
function debit(
  entryType: "DISTRIBUTION_DEBIT" | "DISTRIBUTION_NOT_ESTABLISHED",
  recipientKey: string,
  amount: string,
) {
  return { entryType, recipientKey, deltaTicks: toTicks(amount) };
}
