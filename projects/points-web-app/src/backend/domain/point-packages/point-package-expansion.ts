import {
  gcd,
  POINT_PACKAGE_COMPONENT_LIMIT,
  type PointPackageComponent,
  type PointPackageStatus,
} from "./point-package";

/**
 * パッケージの1つのバージョンの、構成を除く情報。
 * 時刻はUnixミリ秒とする。
 */
export interface PointPackageVersionHeader {
  id: string;
  pointPackageId: string;
  status: PointPackageStatus;
  effectiveAt: number;
}

/**
 * バージョンに属する、直接の構成要素の1件。
 */
export interface PointPackageVersionComponent extends PointPackageComponent {
  pointPackageVersionId: string;
}

/**
 * 子パッケージのバージョンと構成の読み出し先。
 * どちらも、指定したIDの分をまとめて1回で読む。
 */
export interface PointPackageVersionSource {
  /**
   * 指定したパッケージごとに、適用開始時刻が基準時刻以下で最新のバージョンを、構成を除いて返す。
   * 基準時刻の時点でバージョンがないパッケージは、結果に含めない。
   */
  listEffectiveVersions(
    pointPackageIds: readonly string[],
    referenceAt: number,
  ): Promise<PointPackageVersionHeader[]>;

  /**
   * 指定したバージョンの直接の構成要素を、`limit`件まで返す。
   * 件数を数えて上限を判定するため、どの行を返すかは問わない。
   */
  listComponents(
    versionIds: readonly string[],
    limit: number,
  ): Promise<PointPackageVersionComponent[]>;
}

/**
 * 展開を始めるパッケージ。
 * 保存前の構成を検証するときは、保存する予定の利用状態と全構成を渡す。
 */
export interface PointPackageExpansionRoot {
  id: string;
  status: PointPackageStatus;
  components: readonly PointPackageComponent[];
}

/**
 * 展開の条件。
 * 各子パッケージは`referenceAt`以下で最新のバージョンを使う。
 * `excludesInactivePackages`なら、停止中のパッケージ（展開元を含む）を通る経路を除外する。
 */
export interface PointPackageExpansionOptions {
  referenceAt: number;
  excludesInactivePackages: boolean;
}

/**
 * 展開後の評価軸の1件。
 * `weight`は、全評価軸の割合を最大公約数で正規化した正の安全整数とする。
 */
export interface ExpandedWeight {
  evaluationCriterionId: string;
  weight: number;
}

/**
 * 展開の結果。
 * 成功では評価軸ID昇順の割合を返し、停止経路をすべて除外した場合は空にする。
 * 循環では、循環へ至る展開元の直接の構成要素の位置（0始まり）を返す。
 * 構成行の件数と割合の安全整数の範囲を超えた場合は`LIMIT_EXCEEDED`とする。
 */
export type PointPackageExpansion =
  | { ok: true; weights: ExpandedWeight[] }
  | { ok: false; reason: "CYCLE_DETECTED"; componentIndex: number }
  | { ok: false; reason: "LIMIT_EXCEEDED" };

/**
 * パッケージを子パッケージまで展開し、経路上の割合を掛けて同じ評価軸の割合を合算する。
 * 中間値はBigIntの分数で扱い、最後に整数比へ変えて最大公約数で正規化する。
 * 辿る構成行は、展開元の直接の構成を含めて重複を除いて数え、共通の子パッケージは一度だけ読み出す。
 * 途中のパッケージごとには比率を変えず、除外した経路の分は最後の正規化で残りの経路へ配る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#配分の計算順序
 * @see ./point-package-expansion.test.ts
 */
export async function expandPointPackage(
  source: PointPackageVersionSource,
  root: PointPackageExpansionRoot,
  options: PointPackageExpansionOptions,
): Promise<PointPackageExpansion> {
  if (options.excludesInactivePackages && root.status === "INACTIVE") {
    return { ok: true, weights: [] };
  }
  return expandFrom(source, root, options, root.components.length);
}

/**
 * 本人が自動分配に登録した全パッケージを、登録の配分割合を掛けてまとめて展開する。
 * 登録の行は構成行ではないため数えず、登録したパッケージから辿る構成行を重複を除いて数える。
 * 登録が0件なら、空の割合を返す。
 * 循環は保存時に拒否しているため、結果は成功か`LIMIT_EXCEEDED`になる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#分配結果と計算記録の保存
 * @see ./point-package-expansion.test.ts
 */
export async function expandRegisteredPointPackages(
  source: PointPackageVersionSource,
  targets: readonly { pointPackageId: string; weight: number }[],
  options: PointPackageExpansionOptions,
): Promise<PointPackageExpansion> {
  if (targets.length === 0) return { ok: true, weights: [] };
  // 展開元は登録の全体を表す仮のパッケージとし、どのパッケージのIDとも重ならない空文字をIDにする。
  const root: PointPackageExpansionRoot = {
    id: "",
    status: "ACTIVE",
    components: targets.map(({ pointPackageId, weight }) => ({
      type: "PACKAGE",
      id: pointPackageId,
      weight,
    })),
  };
  return expandFrom(source, root, options, 0);
}

// --------------------------------------------------

/**
 * 展開元から子パッケージまで展開する。
 * `rootRowCount`は、上限の件数に数える展開元の構成行の数とする。
 */
async function expandFrom(
  source: PointPackageVersionSource,
  root: PointPackageExpansionRoot,
  options: PointPackageExpansionOptions,
  rootRowCount: number,
): Promise<PointPackageExpansion> {
  const graph = await loadGraph(source, root, options, rootRowCount);
  if (graph === null) return { ok: false, reason: "LIMIT_EXCEEDED" };

  const fractions = new Map<string, Fraction | null>();
  const expanding = new Set<string>([root.id]);
  /**
   * パッケージの展開を、評価軸ごとの分数で返す。
   * 除外したパッケージは`null`、循環を見つけたら`CYCLE_DETECTED`を返す。
   */
  const expand = (pointPackageId: string): Fraction | null | "CYCLE_DETECTED" => {
    if (expanding.has(pointPackageId)) return "CYCLE_DETECTED";
    const memo = fractions.get(pointPackageId);
    if (memo !== undefined) return memo;
    expanding.add(pointPackageId);
    const node = graph.get(pointPackageId)!;
    const children = node === null ? [] : node.map((component) => expandComponent(component));
    expanding.delete(pointPackageId);
    if (children.includes("CYCLE_DETECTED")) return "CYCLE_DETECTED";
    const fraction = node === null ? null : combine(node, children as (Fraction | null)[]);
    fractions.set(pointPackageId, fraction);
    return fraction;
  };
  const expandComponent = (component: PointPackageComponent) =>
    component.type === "AXIS" ? axisFraction(component.id) : expand(component.id);

  const children: (Fraction | null)[] = [];
  for (const [componentIndex, component] of root.components.entries()) {
    const fraction = expandComponent(component);
    if (fraction === "CYCLE_DETECTED")
      return { ok: false, reason: "CYCLE_DETECTED", componentIndex };
    children.push(fraction);
  }
  return toIntegerWeights(combine(root.components, children));
}

/**
 * 評価軸ごとの分子と、共通の分母で表した割合。
 */
interface Fraction {
  numerators: Map<string, bigint>;
  denominator: bigint;
}

/**
 * パッケージIDごとの直接の構成要素。
 * 停止経路の除外で辿らないパッケージは`null`とする。
 */
type PackageGraph = Map<string, readonly PointPackageComponent[] | null>;

/**
 * 展開元から辿れる子パッケージの構成を、階層ごとにまとめて読み出す。
 * 展開元は渡された構成を使い、保存済みのバージョンを読まない。
 * 構成行は、展開元の分を`rootRowCount`件として数え始める。
 * 各階層の構成は上限までの残り＋1件だけ読み、残りを超えたらその時点で`null`を返す。
 */
async function loadGraph(
  source: PointPackageVersionSource,
  root: PointPackageExpansionRoot,
  { referenceAt, excludesInactivePackages }: PointPackageExpansionOptions,
  rootRowCount: number,
): Promise<PackageGraph | null> {
  let remaining = POINT_PACKAGE_COMPONENT_LIMIT - rootRowCount;
  if (remaining < 0) return null;
  const graph: PackageGraph = new Map([[root.id, root.components]]);
  let frontier = childPackageIdsOf(root.components, graph);
  while (frontier.length > 0) {
    const versions = new Map(
      (await source.listEffectiveVersions(frontier, referenceAt)).map((version) => [
        version.pointPackageId,
        version,
      ]),
    );
    const traversed: PointPackageVersionHeader[] = [];
    for (const pointPackageId of frontier) {
      const version = versions.get(pointPackageId);
      // 親のバージョンは、作成済みの子パッケージだけを参照する。
      if (version === undefined) throw new Error("Child point package has no effective version.");
      if (excludesInactivePackages && version.status === "INACTIVE") {
        graph.set(pointPackageId, null);
      } else {
        traversed.push(version);
      }
    }
    if (traversed.length === 0) break;
    const components = await source.listComponents(
      traversed.map((version) => version.id),
      remaining + 1,
    );
    if (components.length > remaining) return null;
    remaining -= components.length;
    const componentsByVersion = Map.groupBy(
      components,
      (component) => component.pointPackageVersionId,
    );
    const loaded: PointPackageComponent[] = [];
    for (const version of traversed) {
      const ofVersion = (componentsByVersion.get(version.id) ?? []).map(({ type, id, weight }) => ({
        type,
        id,
        weight,
      }));
      graph.set(version.pointPackageId, ofVersion);
      loaded.push(...ofVersion);
    }
    frontier = childPackageIdsOf(loaded, graph);
  }
  return graph;
}

/**
 * 構成要素のうち、まだ読み出していない子パッケージのIDを重複なく返す。
 */
function childPackageIdsOf(
  components: readonly PointPackageComponent[],
  graph: PackageGraph,
): string[] {
  const ids = components
    .filter((component) => component.type === "PACKAGE" && !graph.has(component.id))
    .map((component) => component.id);
  return [...new Set(ids)];
}

/**
 * 評価軸1つだけの割合（その軸が100％）を作る。
 */
function axisFraction(evaluationCriterionId: string): Fraction {
  return { numerators: new Map([[evaluationCriterionId, 1n]]), denominator: 1n };
}

/**
 * 直接の構成要素の割合と、各要素の展開を掛け合わせ、同じ評価軸を合算する。
 * 除外した要素（`null`）は合計の割合に含めたまま、分子に加えない。
 * 分母は、各要素の分母の最小公倍数と合計の割合の積とし、最後に約分する。
 */
function combine(
  components: readonly PointPackageComponent[],
  children: readonly (Fraction | null)[],
): Fraction {
  const totalWeight = components.reduce((sum, component) => sum + BigInt(component.weight), 0n);
  const commonDenominator = children.reduce(
    (multiple, child) => (child === null ? multiple : lcm(multiple, child.denominator)),
    1n,
  );
  const numerators = new Map<string, bigint>();
  components.forEach((component, index) => {
    const child = children[index];
    if (child === null || child === undefined) return;
    const scale = BigInt(component.weight) * (commonDenominator / child.denominator);
    for (const [evaluationCriterionId, numerator] of child.numerators) {
      numerators.set(
        evaluationCriterionId,
        (numerators.get(evaluationCriterionId) ?? 0n) + numerator * scale,
      );
    }
  });
  const denominator = totalWeight * commonDenominator;
  const divisor = [...numerators.values()].reduce(gcd, denominator);
  for (const [evaluationCriterionId, numerator] of numerators) {
    numerators.set(evaluationCriterionId, numerator / divisor);
  }
  return { numerators, denominator: denominator / divisor };
}

/**
 * 評価軸ごとの分子を、最大公約数で正規化した整数比にする。
 * 各割合と合計が安全整数を超える場合は`LIMIT_EXCEEDED`とする。
 */
function toIntegerWeights({ numerators }: Fraction): PointPackageExpansion {
  const divisor = [...numerators.values()].reduce(gcd, 0n);
  const weights = [...numerators]
    .map(([evaluationCriterionId, numerator]) => ({
      evaluationCriterionId,
      weight: numerator / divisor,
    }))
    .toSorted((left, right) => compareIds(left.evaluationCriterionId, right.evaluationCriterionId));
  const totalWeight = weights.reduce((sum, { weight }) => sum + weight, 0n);
  if (totalWeight > BigInt(Number.MAX_SAFE_INTEGER)) return { ok: false, reason: "LIMIT_EXCEEDED" };
  return {
    ok: true,
    weights: weights.map(({ evaluationCriterionId, weight }) => ({
      evaluationCriterionId,
      weight: Number(weight),
    })),
  };
}

/**
 * IDを、UTF-16の符号単位の順で比べる。
 * IDはASCIIの文字だけを使うため、D1の文字列の比較と同じ順になる。
 */
function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * 2つの正の整数の最小公倍数を求める。
 */
function lcm(left: bigint, right: bigint): bigint {
  return (left / gcd(left, right)) * right;
}
