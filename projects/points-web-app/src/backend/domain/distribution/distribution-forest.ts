import {
  type DistributionDepthLoader,
  type DistributionNode,
  type DistributionResumePoint,
  type DistributionStage,
  type DistributionTreeOptions,
  resumedDistributorOf,
  traverseDistributionTree,
} from "./distribution-tree";
import { compareRecipientKeys } from "./recipient-key";

/**
 * 1つの元取引の複数の根（代用評価の組）の段階を、処理する順に1つずつ返す。
 * 根を受取先キーの順に並べ、1本の木の全段階を処理してから次の根へ進む。
 * 後の根の読み出しの`receipts`には、前の根の木の全節（根を含む）を先に加える。
 * そのため、根自身の額だけを最初の分配の重みから除き、前の根の額は重みに含める。
 * `trees`は根ごとの走査の起点とし、確定済みの分配の行がある最後の根から再開する。
 * それより前の根の木は確定済みとし、計算し直さずに起点の節を重みに使う。
 * 読み出しが止めたら、後の根へ進まない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配を始める時点
 * @see ./distribution-forest.test.ts
 */
export async function* traverseDistributionForest(
  trees: readonly DistributionResumePoint[],
  options: DistributionTreeOptions,
  loadDepth: DistributionDepthLoader,
): AsyncGenerator<DistributionStage, void, undefined> {
  const { ordered, resumedIndex } = orderedForestOf(trees);
  const baseReceipts = ordered.slice(0, resumedIndex).flatMap(({ nodes }) => nodes);
  for (const tree of ordered.slice(resumedIndex)) {
    const loading = { stopped: false };
    const loadWithBase: DistributionDepthLoader = async (request) => {
      const context = await loadDepth({
        ...request,
        receipts: [...baseReceipts, ...request.receipts],
      });
      loading.stopped = context === null;
      return context;
    };
    const nodes = new Set(tree.nodes);
    for await (const stage of traverseDistributionTree(tree, options, loadWithBase)) {
      yield stage;
      for (const child of stage.children) nodes.add(child);
    }
    if (loading.stopped) return;
    baseReceipts.push(...nodes);
  }
}

/**
 * 森の再開で計算し直す分配元を返し、まだ何も確定していなければ`null`を返す。
 * 確定済みの分配の行がある最後の根（受取先キーの順）の木の、`resumedDistributorOf`の分配元とする。
 * `traverseDistributionForest`が最初に返す段階は、この分配元の段階になる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ./distribution-forest.test.ts
 */
export function resumedDistributorOfForest(
  trees: readonly DistributionResumePoint[],
): DistributionNode | null {
  const { ordered, resumedIndex } = orderedForestOf(trees);
  const resumedTree = ordered[resumedIndex];
  return resumedTree === undefined ? null : resumedDistributorOf(resumedTree);
}

// --------------------------------------------------

/**
 * 根を受取先キーの順に並べ、確定済みの分配の行がある最後の根の位置（なければ0）と返す。
 */
function orderedForestOf(trees: readonly DistributionResumePoint[]): {
  ordered: DistributionResumePoint[];
  resumedIndex: number;
} {
  const ordered = trees.toSorted((left, right) =>
    compareRecipientKeys(rootOf(left).recipientKey, rootOf(right).recipientKey),
  );
  const resumedIndex = Math.max(
    0,
    ordered.findLastIndex(({ startedDistributors }) => startedDistributors.size > 0),
  );
  return { ordered, resumedIndex };
}

/**
 * 走査の起点の根（深さ0の節）を返す。
 */
function rootOf({ nodes }: DistributionResumePoint): DistributionNode {
  // 起点の節は、根を必ず含む。
  return nodes.find((node) => node.parent === null)!;
}
