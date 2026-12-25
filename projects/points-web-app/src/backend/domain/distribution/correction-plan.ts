import type { AutoDistributionMode } from "../evaluation-criteria/evaluation-criterion";
import type { LedgerEntryType } from "../points/point-ledger-entry";
import {
  type DistributionEntryType,
  plannedRowsOf,
  type PlannedDistributionRow,
} from "./commit-units";
import {
  childNodeOf,
  compareNodes,
  type DistributionNode,
  type DistributionStage,
  rootNodeOf,
} from "./distribution-tree";
import { compareRecipientKeys, compareTexts } from "./recipient-key";

/**
 * 訂正の契機の条件で計算し直した、1つの元取引の新しい結果全体。
 * `roots`は根の新しい額の節を処理する順に、`stages`は森を走査した段階を処理する順に並べる。
 * @see ./distribution-forest.ts
 */
export interface RecalculatedForest {
  mode: AutoDistributionMode;
  roots: readonly DistributionNode[];
  stages: readonly DistributionStage[];
}

/**
 * 確定済みの行の、訂正の計画に使う列。
 * `recipientKey`は、新しい結果の計算と同じ文脈の帰属の受取先キーとする。
 * `receivedAt`は、初回行の受領日時（未受領と初回行でない行は`null`）とする。
 */
interface CommittedRowColumns {
  id: string;
  targetLedgerEntryId: string;
  previousLedgerEntryId: string | null;
  recipientKey: string;
  deltaTicks: bigint;
  correctionTriggerId: string | null;
  receivedAt: number | null;
}

/**
 * 1つの元取引の確定済みの行（初回行と訂正の行）。
 * 根の行は分配元の行（`parentLedgerEntryId`）を持たず、分配の行は分配元の対象の初回行を持つ。
 */
export type CommittedOriginRow = CommittedRowColumns &
  (
    | { parentLedgerEntryId: null; entryType: LedgerEntryType }
    | { parentLedgerEntryId: string; entryType: DistributionEntryType }
  );

/**
 * 訂正する元取引の確定済みの行と、今の訂正の契機。
 */
export interface CommittedOrigin {
  correctionTriggerId: string;
  rows: readonly CommittedOriginRow[];
}

/**
 * 差額を足す既存の対象。
 * `ledgerEntryId`は対象の初回行（`target_ledger_entry_id`）、`lastLedgerEntryId`は対象の末尾の行（`previous_ledger_entry_id`）とする。
 */
export interface CorrectionTarget {
  ledgerEntryId: string;
  lastLedgerEntryId: string;
}

/**
 * 根の対象の訂正。
 * `node`は新しい結果の根の節とし、旧結果にだけある根では旧結果の根の節とする。
 * `target`が`null`なら、新しい対象（初回行が自分）とする。
 */
export interface PlannedRootCorrection {
  node: DistributionNode;
  recipientKey: string;
  deltaTicks: bigint;
  target: CorrectionTarget | null;
}

/**
 * 分配の対象の訂正。
 * `deltaTicks`は新しい額から旧結果の額を引いた差額とする。
 * `distributor`と`child`は、新しい結果の節とし、旧結果にだけある対象では旧結果の木の節とする。
 * `target`が`null`なら、新しい対象（初回行が自分）とする。
 */
export interface PlannedCorrectionRow extends PlannedDistributionRow {
  target: CorrectionTarget | null;
}

/**
 * 1つの元取引の、まだ確定していない訂正の計画。
 * `stages`は分配元ごとの行とし、`takeCommitUnit`で1回に確定する行を切り出せる。
 * `targetIds`は、既存の対象に対応する節から対象の初回行IDを引けるようにしたもので、新しい対象の分配元の行は`targetIds.get(row.distributor)`で決める。
 * 新しい根・受取の対象を確定したら、呼び出し側がその節と行IDを`targetIds`へ足す。
 */
export interface CorrectionPlan {
  roots: PlannedRootCorrection[];
  stages: PlannedCorrectionRow[][];
  targetIds: Map<DistributionNode, string>;
}

/**
 * 新しい結果全体と旧結果の確定済みの行から、訂正の行を計画する。
 * 新旧の対象は、経路（分配元の対象・種別・受取先キー）で対応させる。
 * 帰属統合で同じ経路の旧対象が複数あれば、初回行の`(受領日時, ID)`が最も小さい対象を対応させ、残りは部分木ごと0へ訂正する。
 * 未受領の対象の受領日時は、どの受領よりも後として比べる。
 * 後から別の受領で統合しても、残す対象は変わらない。
 * 旧結果の額は、対象ごとに今の契機以外の行（初回行と訂正差額）の合計とし、新しい結果にない旧対象は0へ訂正する。
 * 分配の成立・不成立が変われば、引き落としか不成立の旧対象を0へ訂正し、新しい種別の対象を作る。
 * 並びは、新しい結果の処理順の後に、旧結果にだけある対象を旧結果の木の順とし、差額が0の対象も含める。
 * 今の契機の行がある対象は確定済みとして除くため、続きの回でも同じ計算から残りだけを返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#元の分配時点の条件での再計算
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ./correction-plan.test.ts
 */
export function planCorrectionRows(
  forest: RecalculatedForest,
  committed: CommittedOrigin,
): CorrectionPlan {
  const { roots: oldRoots, children: oldChildren } = oldTargetsOf(committed);
  const rootsByKey = earliestReceivedBy(oldRoots, ({ recipientKey }) => recipientKey);
  const childrenByPath = earliestReceivedBy(oldChildren, (target) =>
    pathKeyOf(target.parentLedgerEntryId, target.entryType, target.recipientKey),
  );
  const matched = new Set<OldTarget>();
  const targetIds = new Map<DistributionNode, string>();

  const roots = forest.roots.map((node): PlannedRootCorrection => {
    const old = rootsByKey.get(node.recipientKey);
    if (old !== undefined) {
      matched.add(old);
      targetIds.set(node, old.ledgerEntryId);
    }
    return rootCorrectionOf(node, node.receivedTicks, old);
  });
  const stages = forest.stages.map((stage) =>
    plannedRowsOf(stage, forest.mode).map((row): PlannedCorrectionRow => {
      const parentId = targetIds.get(row.distributor);
      const old =
        parentId === undefined
          ? undefined
          : childrenByPath.get(pathKeyOf(parentId, row.entryType, row.recipientKey));
      if (old !== undefined) {
        matched.add(old);
        if (row.child !== null) targetIds.set(row.child, old.ledgerEntryId);
      }
      return { ...row, deltaTicks: row.deltaTicks - (old?.ticks ?? 0n), target: targetOf(old) };
    }),
  );

  const oldTree = oldTreeOf(oldRoots, oldChildren, targetIds);
  for (const { node, target } of oldTree.roots) {
    if (!matched.has(target)) roots.push(rootCorrectionOf(node, 0n, target));
  }
  for (const { distributor, entries } of oldTree.groups) {
    stages.push(
      entries
        .filter(({ target }) => !matched.has(target))
        .map(({ target, child }) => ({
          distributor,
          entryType: target.entryType,
          recipientKey: target.recipientKey,
          deltaTicks: -target.ticks,
          child,
          target: targetOf(target),
        })),
    );
  }

  const correctedIds = new Set(
    [...oldRoots, ...oldChildren]
      .filter(({ corrected }) => corrected)
      .map(({ ledgerEntryId }) => ledgerEntryId),
  );
  const isPending = ({ target }: { target: CorrectionTarget | null }) =>
    target === null || !correctedIds.has(target.ledgerEntryId);
  return {
    roots: roots.filter(isPending),
    stages: stages.map((rows) => rows.filter(isPending)).filter((rows) => rows.length > 0),
    targetIds,
  };
}

// --------------------------------------------------

/**
 * 旧結果の1つの対象。
 * `ticks`は今の契機以外の行の合計、`corrected`は今の契機の行があるかとする。
 * `receivedAt`は対象の初回行の受領日時とする。
 */
interface OldTarget extends CorrectionTarget {
  recipientKey: string;
  receivedAt: number | null;
  ticks: bigint;
  corrected: boolean;
}

/**
 * 旧結果の分配の対象。
 */
interface OldChildTarget extends OldTarget {
  parentLedgerEntryId: string;
  entryType: DistributionEntryType;
}

/**
 * 旧結果の木の、1つの分配元の対象。
 * `child`は受取の対象の節とし、引き落とし・不成立では`null`とする。
 */
interface OldTreeGroup {
  distributor: DistributionNode;
  entries: { target: OldChildTarget; child: DistributionNode | null }[];
}

/**
 * 分配元の中の対象の並びで、引き落とし・不成立を受取より先にする順位。
 */
const ENTRY_TYPE_ORDER: Record<DistributionEntryType, number> = {
  DISTRIBUTION_DEBIT: 0,
  DISTRIBUTION_NOT_ESTABLISHED: 1,
  DISTRIBUTION_CREDIT: 2,
};

/**
 * 確定済みの行を対象ごとにまとめ、根と分配の対象に分ける。
 * 対象の末尾の行は、同じ対象のどの行の`previous_ledger_entry_id`にもならない行とする。
 */
function oldTargetsOf({ correctionTriggerId, rows }: CommittedOrigin): {
  roots: OldTarget[];
  children: OldChildTarget[];
} {
  const previousIds = new Set(rows.map(({ previousLedgerEntryId }) => previousLedgerEntryId));
  const roots: OldTarget[] = [];
  const children: OldChildTarget[] = [];
  for (const [ledgerEntryId, targetRows] of Map.groupBy(rows, (row) => row.targetLedgerEntryId)) {
    const initial = targetRows.find(({ id }) => id === ledgerEntryId)!;
    const target: OldTarget = {
      ledgerEntryId,
      lastLedgerEntryId: targetRows.find(({ id }) => !previousIds.has(id))!.id,
      recipientKey: initial.recipientKey,
      receivedAt: initial.receivedAt,
      ticks: targetRows
        .filter((row) => row.correctionTriggerId !== correctionTriggerId)
        .reduce((sum, { deltaTicks }) => sum + deltaTicks, 0n),
      corrected: targetRows.some((row) => row.correctionTriggerId === correctionTriggerId),
    };
    if (initial.parentLedgerEntryId === null) {
      roots.push(target);
    } else {
      const { parentLedgerEntryId, entryType } = initial;
      children.push({ ...target, parentLedgerEntryId, entryType });
    }
  }
  return { roots, children };
}

/**
 * 旧結果の対象を、キーごとに初回行の`(受領日時, ID)`が最も小さい1件にまとめる。
 */
function earliestReceivedBy<Target extends OldTarget>(
  targets: readonly Target[],
  keyOf: (target: Target) => string,
): Map<string, Target> {
  const receivedOrder = ({ receivedAt }: OldTarget) => receivedAt ?? Number.POSITIVE_INFINITY;
  const earliest = new Map<string, Target>();
  for (const target of targets.toSorted(
    (left, right) =>
      receivedOrder(left) - receivedOrder(right) ||
      compareTexts(left.ledgerEntryId, right.ledgerEntryId),
  )) {
    const key = keyOf(target);
    if (!earliest.has(key)) earliest.set(key, target);
  }
  return earliest;
}

/**
 * 旧結果の対象から木を組み直し、走査と同じ順（根は受取先キーの順、木の中は深さと節の順）に返す。
 * 組み直した節の対象の初回行IDを、`targetIds`へ足す。
 */
function oldTreeOf(
  roots: readonly OldTarget[],
  children: readonly OldChildTarget[],
  targetIds: Map<DistributionNode, string>,
): { roots: { node: DistributionNode; target: OldTarget }[]; groups: OldTreeGroup[] } {
  const childrenOf = Map.groupBy(children, ({ parentLedgerEntryId }) => parentLedgerEntryId);
  const rootEntries = roots
    .toSorted((left, right) => compareRecipientKeys(left.recipientKey, right.recipientKey))
    .map((target) => ({ node: rootNodeOf(target.recipientKey, target.ticks), target }));
  const groups: OldTreeGroup[] = [];
  for (const root of rootEntries) {
    targetIds.set(root.node, root.target.ledgerEntryId);
    let level: { node: DistributionNode; target: OldTarget }[] = [root];
    while (level.length > 0) {
      const next: typeof level = [];
      for (const { node, target } of level.toSorted((left, right) =>
        compareNodes(left.node, right.node),
      )) {
        const entries = (childrenOf.get(target.ledgerEntryId) ?? [])
          .toSorted(
            (left, right) =>
              ENTRY_TYPE_ORDER[left.entryType] - ENTRY_TYPE_ORDER[right.entryType] ||
              compareRecipientKeys(left.recipientKey, right.recipientKey),
          )
          .map((child) => {
            if (child.entryType !== "DISTRIBUTION_CREDIT") return { target: child, child: null };
            const childNode = childNodeOf(node, child.recipientKey, child.ticks);
            targetIds.set(childNode, child.ledgerEntryId);
            next.push({ node: childNode, target: child });
            return { target: child, child: childNode };
          });
        groups.push({ distributor: node, entries });
      }
      level = next;
    }
  }
  return { roots: rootEntries, groups };
}

/**
 * 根の対象の訂正を作る。
 */
function rootCorrectionOf(
  node: DistributionNode,
  newTicks: bigint,
  old: OldTarget | undefined,
): PlannedRootCorrection {
  return {
    node,
    recipientKey: node.recipientKey,
    deltaTicks: newTicks - (old?.ticks ?? 0n),
    target: targetOf(old),
  };
}

/**
 * 旧結果の対象を、差額を足す既存の対象にし、なければ`null`を返す。
 */
function targetOf(old: OldTarget | undefined): CorrectionTarget | null {
  if (old === undefined) return null;
  return { ledgerEntryId: old.ledgerEntryId, lastLedgerEntryId: old.lastLedgerEntryId };
}

/**
 * 分配の対象を一意に表す、`(分配元の対象, 種別, 受取先キー)`のキーを作る。
 */
function pathKeyOf(
  parentId: string,
  entryType: DistributionEntryType,
  recipientKey: string,
): string {
  return JSON.stringify([parentId, entryType, recipientKey]);
}
