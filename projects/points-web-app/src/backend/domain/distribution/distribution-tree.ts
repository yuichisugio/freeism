import type { AutoDistributionMode } from "../evaluation-criteria/evaluation-criterion";
import {
  calculateDistribution,
  type DistributionResult,
  type DistributorSetting,
  type EvaluationWeights,
} from "./calculate-distribution";
import { compareRecipientKeys, isUserRecipientKey } from "./recipient-key";

/**
 * 1つの元取引の中で、受け取った1か所（根は元取引の受取、他は分配の受取）。
 * 深さは根を0とし、`parent`は分配元の節とする。
 * 1つの分配元の子は、受取先ごとに1つだけある。
 */
export interface DistributionNode {
  recipientKey: string;
  depth: number;
  receivedTicks: bigint;
  parent: DistributionNode | null;
}

/**
 * 1つの元取引で一定の条件。
 * `mode`と`unitTicks`は、配るポイントの評価軸の、元取引の基準時刻の分配方式と最小単位とする。
 */
export interface DistributionTreeOptions {
  mode: AutoDistributionMode;
  unitTicks: bigint;
}

/**
 * 走査を始める位置。
 * `nodes`は、根と、確定済みの受取の行から組み直した節とする。
 * `startedDistributors`は、確定済みの分配の行（受取・引き落とし・不成立）を持つ分配元の節とする。
 * まだ何も確定していなければ、根だけと空の集合を渡す。
 */
export interface DistributionResumePoint {
  nodes: readonly DistributionNode[];
  startedDistributors: ReadonlySet<DistributionNode>;
}

/**
 * 1つの深さの計算に必要な読み出しの要求。
 * `distributors`は、この深さで分配を計算する節を、処理する順に並べる。
 * `receipts`は、この元取引で受け取った節とし、深さ0では空、深さ1以降は根を含むこの深さ以前の全節とする。
 * 評価を起点とする元取引では、読み出しが`receipts`の額を、配るポイントの評価軸の重みへ受取先ごとに足す。
 * 譲渡を起点とする元取引では、受取額を累計評価額に含めないため足さない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#配分の計算順序
 */
export interface DistributionDepthRequest {
  depth: number;
  distributors: readonly DistributionNode[];
  receipts: readonly DistributionNode[];
}

/**
 * 1つの深さの計算に使う、元取引の基準時刻の設定と重み。
 * `distributorSettings`は受取先キーごとの設定とし、自動分配が無効な受取人は含めない。
 * `evaluationWeights`は、`receipts`を反映した、この深さの全分配元に共通の重みとする。
 */
export interface DistributionDepthContext {
  distributorSettings: ReadonlyMap<string, DistributorSetting>;
  evaluationWeights: EvaluationWeights;
}

/**
 * 1つの深さの設定と重みを読み出す。
 * 待機や予算の上限で止めるときは`null`を返す。
 */
export type DistributionDepthLoader = (
  request: DistributionDepthRequest,
) => Promise<DistributionDepthContext | null>;

/**
 * 1回の分配（段階）。
 * `children`は、成立した分配の他者への割当を受け取った節とし、`result.allocations`と同じ順に並べる。
 * 分配を始めなかった受取人の段階は作らない。
 */
export interface DistributionStage {
  distributor: DistributionNode;
  result: Exclude<DistributionResult, { status: "NOT_STARTED" }>;
  children: readonly DistributionNode[];
}

/**
 * 元取引の受取（根）の節を作る。
 */
export function rootNodeOf(recipientKey: string, receivedTicks: bigint): DistributionNode {
  return { recipientKey, depth: 0, receivedTicks, parent: null };
}

/**
 * 分配で受け取った節を作る。
 */
export function childNodeOf(
  parent: DistributionNode,
  recipientKey: string,
  receivedTicks: bigint,
): DistributionNode {
  return { recipientKey, depth: parent.depth + 1, receivedTicks, parent };
}

/**
 * 1つの元取引の段階を、処理する順に1つずつ返す。
 * 同じ深さの全節を処理してから次の深さへ進み、深さの中は`compareNodes`の順とする。
 * 本人が分からない宛先と本人への割当は再分配せず、同じ経路で同じ人に戻った節は循環の規則で止める。
 * 再開では、`resumedDistributorOf`の分配元（分割の途中かもしれない）以降だけを計算し、最初の段階をその分配元の段階にする。
 * それより前の分配元は計算し直さず、確定済みの子の節を使う。
 * 計算し直した分配元が成立なら、確定済みの子がある受取先は、その子の節を返す。
 * 再開の時点の設定と重みで計算し直すため、確定済みの行と合うかは、呼び出し側が`matchesCommittedRows`で照らす。
 * 途中でやめるときは、呼び出し側が反復をやめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#再分配と循環
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 * @see ./distribution-tree.test.ts
 */
export async function* traverseDistributionTree(
  { nodes, startedDistributors }: DistributionResumePoint,
  options: DistributionTreeOptions,
  loadDepth: DistributionDepthLoader,
): AsyncGenerator<DistributionStage, void, undefined> {
  const committedChildren = Map.groupBy(
    nodes.filter((node) => node.parent !== null),
    (node) => node.parent!,
  );
  const resumed = resumedDistributorOf({ startedDistributors });
  const startDepth = resumed?.depth ?? 0;
  let known = nodes
    .filter((node) => node.depth <= startDepth)
    .toSorted((left, right) => left.depth - right.depth || compareNodes(left, right));
  let current = known.filter((node) => node.depth === startDepth);
  for (let depth = startDepth; current.length > 0; depth += 1) {
    const frontier = current.filter((node) => redistributes(node, options.mode));
    const resumeIndex = resumed === null ? 0 : Math.max(0, frontier.indexOf(resumed));
    const nextNodes = frontier
      .slice(0, resumeIndex)
      .flatMap((node) => committedChildren.get(node) ?? []);
    const pending = frontier.slice(resumeIndex);
    if (pending.length === 0) return;
    const context = await loadDepth({
      depth,
      distributors: pending,
      receipts: depth === 0 ? [] : known,
    });
    if (context === null) return;
    for (const node of pending) {
      const stage = stageOf(node, options, context, committedChildren.get(node) ?? []);
      if (stage === null) continue;
      yield stage;
      nextNodes.push(...stage.children);
    }
    current = nextNodes.toSorted(compareNodes);
    known = [...known, ...current];
  }
}

/**
 * 再開で計算し直す分配元を返し、まだ何も確定していなければ`null`を返す。
 * 確定済みの行を持つ最も深い分配元のうち、処理順で最後のものとする。
 * 1つの分配は確定の回をまたぐことがあるため、この分配元だけは途中まで確定しているかもしれない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分割確定と再開
 */
export function resumedDistributorOf({
  startedDistributors,
}: Pick<DistributionResumePoint, "startedDistributors">): DistributionNode | null {
  let resumed: DistributionNode | null = null;
  for (const node of startedDistributors) {
    if (
      resumed === null ||
      node.depth > resumed.depth ||
      (node.depth === resumed.depth && compareNodes(node, resumed) > 0)
    ) {
      resumed = node;
    }
  }
  return resumed;
}

/**
 * 同じ深さの節を、処理する順で比べる。
 * 受取先キーの順とし、同じ受取先への別経路は、根からの経路の受取先キーを要素ごとに比べる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#再分配と循環
 */
export function compareNodes(left: DistributionNode, right: DistributionNode): number {
  const order = compareRecipientKeys(left.recipientKey, right.recipientKey);
  if (order !== 0 || left.parent === right.parent) return order;
  const leftPath = pathOf(left);
  const rightPath = pathOf(right);
  for (const [index, recipientKey] of leftPath.entries()) {
    const pathOrder = compareRecipientKeys(recipientKey, rightPath[index]!);
    if (pathOrder !== 0) return pathOrder;
  }
  return 0;
}

// --------------------------------------------------

/**
 * 根からその節までの受取先キーの並びを返す。
 */
function pathOf(node: DistributionNode): string[] {
  const path: string[] = [];
  for (let current: DistributionNode | null = node; current !== null; current = current.parent) {
    path.push(current.recipientKey);
  }
  return path.reverse();
}

/**
 * 節の受取人が再分配するかを、本人かどうかと循環の規則で判定する。
 * 同じ経路で同じ人に戻った場合、取り分方式は直前に通ったときより受取額が減っていれば続ける。
 * 追加発行方式は、配るポイントの軸と方式が元取引の中で一定のため、戻った区間に必ず追加発行があり、止める。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#再分配と循環
 */
function redistributes(node: DistributionNode, mode: AutoDistributionMode): boolean {
  if (!isUserRecipientKey(node.recipientKey)) return false;
  const previous = previousVisitOf(node);
  if (previous === null) return true;
  return mode === "OWN_SHARE" && node.receivedTicks < previous.receivedTicks;
}

/**
 * 同じ経路で、直前に同じ受取人を通った節を返す。
 */
function previousVisitOf(node: DistributionNode): DistributionNode | null {
  for (let ancestor = node.parent; ancestor !== null; ancestor = ancestor.parent) {
    if (ancestor.recipientKey === node.recipientKey) return ancestor;
  }
  return null;
}

/**
 * 節の受取人の設定で1回の分配を計算し、分配を始めた場合だけ段階を返す。
 * 他者への割当のうち、確定済みの子の節がある受取先は、その節を使う。
 */
function stageOf(
  node: DistributionNode,
  { unitTicks }: DistributionTreeOptions,
  { distributorSettings, evaluationWeights }: DistributionDepthContext,
  committedChildren: readonly DistributionNode[],
): DistributionStage | null {
  const setting = distributorSettings.get(node.recipientKey);
  if (setting === undefined) return null;
  const result = calculateDistribution({
    sourceRecipientKey: node.recipientKey,
    receivedTicks: node.receivedTicks,
    unitTicks,
    setting,
    evaluationWeights,
  });
  if (result.status === "NOT_STARTED") return null;
  if (result.status === "NOT_ESTABLISHED") return { distributor: node, result, children: [] };
  const committed = new Map(committedChildren.map((child) => [child.recipientKey, child]));
  const children = result.allocations.map(
    ({ recipientKey, ticks }) =>
      committed.get(recipientKey) ?? childNodeOf(node, recipientKey, ticks),
  );
  return { distributor: node, result, children };
}
