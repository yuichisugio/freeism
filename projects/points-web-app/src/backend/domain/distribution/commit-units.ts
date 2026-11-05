import type { AutoDistributionMode } from "../evaluation-criteria/evaluation-criterion";
import type { DISTRIBUTION_ENTRY_TYPES } from "../points/point-ledger-entry";
import { COMMIT_UNIT_RECEIPT_STAGE_LIMIT } from "./distribution-limits";
import {
  childNodeOf,
  type DistributionNode,
  type DistributionResumePoint,
  type DistributionStage,
  rootNodeOf,
} from "./distribution-tree";

export type DistributionEntryType = (typeof DISTRIBUTION_ENTRY_TYPES)[number];

/**
 * 段階から作る、ポイント増減履歴の1行。
 * 分配元の行（`parent_ledger_entry_id`）は、`distributor`の節の行とする。
 * `recipientKey`は、引き落とし・不成立では分配元、受取では受取先とする。
 * `child`は、受取の行では受け取った節、それ以外では`null`とする。
 */
export interface PlannedDistributionRow {
  distributor: DistributionNode;
  entryType: DistributionEntryType;
  recipientKey: string;
  deltaTicks: bigint;
  child: DistributionNode | null;
}

/**
 * 確定済みの分配の行。
 * `point_ledger_entry`の同じ元取引の行のうち、分配の種別の行を渡す。
 */
export interface CommittedDistributionRow {
  id: string;
  parentLedgerEntryId: string;
  entryType: DistributionEntryType;
  recipientKey: string;
  deltaTicks: bigint;
}

/**
 * 確定済みの行から組み直した、1つの元取引の進み具合。
 * `nodes`と`startedDistributors`は、そのまま走査の起点に渡す。
 * `ledgerEntryIds`は節の行IDとし、新しい行を確定するときに、受取の行の子の節を足していく。
 * `committedRows`は組み直した時点の確定済みの行を、分配元の節ごとに`(種別, 受取先キー)`から額（ticks）へ引けるようにしたもので、確定しても足さない。
 * そのため、確定した後の続きは`takeCommitUnit`の`rest`から取り、同じ段階を`uncommittedRowsOf`へ再び通さない。
 */
export interface DistributionProgress extends DistributionResumePoint {
  nodes: DistributionNode[];
  startedDistributors: Set<DistributionNode>;
  ledgerEntryIds: Map<DistributionNode, string>;
  committedRows: Map<DistributionNode, Map<string, bigint>>;
}

/**
 * 1つの段階を、ポイント増減履歴の行にする。
 * 成立した取り分方式では、他者への配分の合計を引き落とす行を先に置き、他者への受取の行を受取先キーの順に続ける。
 * 成立した追加発行方式では、受取の行だけにする。
 * 不成立では1行とし、取り分方式は分配枠を引き落とし、追加発行方式は0にする。
 * 本人への割当は本人に残すため、行を作らない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配方式
 * @see ./commit-units.test.ts
 */
export function plannedRowsOf(
  { distributor, result, children }: DistributionStage,
  mode: AutoDistributionMode,
): PlannedDistributionRow[] {
  const { recipientKey } = distributor;
  if (result.status === "NOT_ESTABLISHED") {
    const deltaTicks = mode === "OWN_SHARE" ? -result.frameTicks : 0n;
    return [
      {
        distributor,
        entryType: "DISTRIBUTION_NOT_ESTABLISHED",
        recipientKey,
        deltaTicks,
        child: null,
      },
    ];
  }
  const credits = children.map((child): PlannedDistributionRow => ({
    distributor,
    entryType: "DISTRIBUTION_CREDIT",
    recipientKey: child.recipientKey,
    deltaTicks: child.receivedTicks,
    child,
  }));
  if (mode === "ADDITIONAL_ISSUANCE") return credits;
  const debitTicks = credits.reduce((sum, { deltaTicks }) => sum - deltaTicks, 0n);
  return [
    {
      distributor,
      entryType: "DISTRIBUTION_DEBIT",
      recipientKey,
      deltaTicks: debitTicks,
      child: null,
    },
    ...credits,
  ];
}

/**
 * 元取引の受取の行と、確定済みの分配の行から、節と行IDを組み直す。
 * 行の並びによらず、根から親子をたどって深さの順に節を作る。
 * 受取の行は子の節にし、どれかの行の親になった節を、確定済みの分配元とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
export function rebuildDistributionProgress(
  root: { ledgerEntryId: string; recipientKey: string; receivedTicks: bigint },
  rows: readonly CommittedDistributionRow[],
): DistributionProgress {
  const rowsByParent = Map.groupBy(rows, (row) => row.parentLedgerEntryId);
  const rootNode = rootNodeOf(root.recipientKey, root.receivedTicks);
  const progress: DistributionProgress = {
    nodes: [rootNode],
    startedDistributors: new Set(),
    ledgerEntryIds: new Map([[rootNode, root.ledgerEntryId]]),
    committedRows: new Map(),
  };
  // 節を足しながら同じ配列をたどり、根から深さの順に子の行を読む。
  for (const node of progress.nodes) {
    const childRows = rowsByParent.get(progress.ledgerEntryIds.get(node)!) ?? [];
    if (childRows.length === 0) continue;
    progress.startedDistributors.add(node);
    progress.committedRows.set(
      node,
      new Map(childRows.map((row) => [rowKeyOf(row.entryType, row.recipientKey), row.deltaTicks])),
    );
    for (const row of childRows) {
      if (row.entryType !== "DISTRIBUTION_CREDIT") continue;
      const child = childNodeOf(node, row.recipientKey, row.deltaTicks);
      progress.nodes.push(child);
      progress.ledgerEntryIds.set(child, row.id);
    }
  }
  return progress;
}

/**
 * 段階を行にし、確定済みの行を除いて、段階ごとの未確定の行を返す。
 * 確定済みの行は、`(分配元の節, 種別, 受取先キー)`で照らす。
 * 1つの元取引の訂正でない分配の行では、一意制約の他の列（訂正の契機・評価軸・対象月など）は一定のため、この組で一意になる。
 * 未確定の行が残らない段階は除く。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
export function uncommittedRowsOf(
  stages: readonly DistributionStage[],
  mode: AutoDistributionMode,
  { committedRows }: Pick<DistributionProgress, "committedRows">,
): PlannedDistributionRow[][] {
  const isCommitted = (row: PlannedDistributionRow) =>
    committedRows.get(row.distributor)?.has(rowKeyOf(row.entryType, row.recipientKey)) ?? false;
  return stages
    .map((stage) => plannedRowsOf(stage, mode).filter((row) => !isCommitted(row)))
    .filter((rows) => rows.length > 0);
}

/**
 * 再開で計算し直した分配元の段階が、その分配元の確定済みの行と、鍵`(種別, 受取先キー)`と額で合うかを判定する。
 * 確定済みの行がすべて同じ額で段階の行にあれば合うとし、まだ確定していない行は問わない。
 * `stage`が別の分配元の段階か`null`なら、計算し直した分配元は分配を始めなくなったため、合わないとする。
 * 合わないまま確定すると、引き落としや受取を重ねて確定するため、呼び出し側は確定せずに止める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ./commit-units.test.ts
 */
export function matchesCommittedRows(
  distributor: DistributionNode,
  stage: DistributionStage | null,
  mode: AutoDistributionMode,
  { committedRows }: Pick<DistributionProgress, "committedRows">,
): boolean {
  const plannedTicks = new Map(
    (stage?.distributor === distributor ? plannedRowsOf(stage, mode) : []).map((row) => [
      rowKeyOf(row.entryType, row.recipientKey),
      row.deltaTicks,
    ]),
  );
  return [...(committedRows.get(distributor) ?? [])].every(
    ([key, ticks]) => plannedTicks.get(key) === ticks,
  );
}

/**
 * 段階ごとの未確定の行から、1回で確定する行を先頭から切り出す。
 * 受取段階の合計が上限以下になるまで段階を丸ごと入れ、1つの分配は回をまたがない。
 * 先頭の段階だけで上限を超えるときは、受取の行を上限で分け、その前の引き落とし・不成立の行を最初の回に入れる。
 * `rest`は、残りの段階ごとの行とする。
 * 訂正の計画の行など、分配の行を拡げた行も、渡した型のまま返す。
 * `usedCount`は、同じ回に先に入れる行（訂正の根など）の数とし、受取段階の合計に足す。
 * 先に入れる行があれば、上限を超える分配は分けずに次の回にする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
export function takeCommitUnit<Row extends PlannedDistributionRow>(
  stages: readonly Row[][],
  usedCount = 0,
): {
  rows: Row[];
  rest: Row[][];
} {
  const rows: Row[] = [];
  let creditCount = usedCount;
  for (const [index, stageRows] of stages.entries()) {
    const creditIndexes = stageRows.flatMap((row, rowIndex) => (isCredit(row) ? [rowIndex] : []));
    if (creditCount + creditIndexes.length <= COMMIT_UNIT_RECEIPT_STAGE_LIMIT) {
      rows.push(...stageRows);
      creditCount += creditIndexes.length;
      continue;
    }
    if (index > 0 || usedCount > 0) return { rows, rest: stages.slice(index) };
    // 上限の次の受取の行から、次の回にする。
    const splitIndex = creditIndexes[COMMIT_UNIT_RECEIPT_STAGE_LIMIT]!;
    return {
      rows: stageRows.slice(0, splitIndex),
      rest: [stageRows.slice(splitIndex), ...stages.slice(1)],
    };
  }
  return { rows, rest: [] };
}

// --------------------------------------------------

/**
 * 1つの分配元の中で行を一意に表す、`(種別, 受取先キー)`のキーを作る。
 */
function rowKeyOf(entryType: DistributionEntryType, recipientKey: string): string {
  return JSON.stringify([entryType, recipientKey]);
}

/**
 * 受取段階として数える行かを判定する。
 */
function isCredit({ entryType }: PlannedDistributionRow): boolean {
  return entryType === "DISTRIBUTION_CREDIT";
}
