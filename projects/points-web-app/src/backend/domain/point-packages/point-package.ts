/**
 * 公式パッケージの利用状態。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const POINT_PACKAGE_STATUSES = ["ACTIVE", "INACTIVE"] as const;

export type PointPackageStatus = (typeof POINT_PACKAGE_STATUSES)[number];

/**
 * パッケージの直接の構成要素の種類。
 * 評価軸は`AXIS`、子パッケージは`PACKAGE`とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#テーブルデータ構造
 */
export const POINT_PACKAGE_COMPONENT_TYPES = ["AXIS", "PACKAGE"] as const;

export type PointPackageComponentType = (typeof POINT_PACKAGE_COMPONENT_TYPES)[number];

/**
 * パッケージの管理者を表す、Organizationの`member.role`。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#権限
 */
export const POINT_PACKAGE_ADMIN_ROLE = "packageAdmin" as const;

/**
 * 直接の構成要素の最大件数。
 * 子パッケージまで展開して辿る構成行も、同じ件数を上限とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 */
export const POINT_PACKAGE_COMPONENT_LIMIT = 1_000;

/**
 * パッケージの直接の構成要素。
 * `id`は、`type`に対応する評価軸または子パッケージのIDとする。
 * `weight`は正の安全整数の割合とする。
 */
export interface PointPackageComponent {
  type: PointPackageComponentType;
  id: string;
  weight: number;
}

/**
 * 管理者が変更できる、パッケージの設定と全構成。
 * 構成は表示順に並べる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 */
export interface PointPackageSettings {
  name: string;
  description: string | null;
  relatedUrl: string[];
  status: PointPackageStatus;
  isPublic: boolean;
  components: PointPackageComponent[];
}

/**
 * 作成で省いた項目に使う初期値。
 * 停止中・非公開とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 */
export const DEFAULT_POINT_PACKAGE_SETTINGS = {
  description: null,
  relatedUrl: [],
  status: "INACTIVE",
  isPublic: false,
} as const satisfies Omit<PointPackageSettings, "name" | "components">;

/**
 * 保存済みのパッケージ。
 * 構成は最新のバージョンの構成、`latestVersion`はそのバージョンのIDと適用開始時刻とする。
 * 時刻はUnixミリ秒とする。
 */
export interface PointPackage extends PointPackageSettings {
  id: string;
  organizationId: string;
  version: number;
  updatedByUserId: string;
  createdAt: number;
  updatedAt: number;
  latestVersion: { id: string; effectiveAt: number };
}

/**
 * 構成要素の種類とIDの組を、重複の判定に使う1つの文字列にする。
 */
export function componentKeyOf(component: Pick<PointPackageComponent, "type" | "id">): string {
  return `${component.type}:${component.id}`;
}

/**
 * 全構成の割合を最大公約数で割る。
 * 合計の割合が安全整数を超える場合は`null`を返す。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#公式パッケージの作成更新削除
 * @see ./point-package.test.ts
 */
export function normalizeComponentWeights(
  components: readonly PointPackageComponent[],
): PointPackageComponent[] | null {
  const weights = components.map((component) => BigInt(component.weight));
  const divisor = weights.reduce(gcd, 0n);
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0n) / divisor;
  if (totalWeight > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return components.map((component, index) => ({
    ...component,
    weight: Number(weights[index]! / divisor),
  }));
}

/**
 * 構成の計算条件（種類・ID・割合の組）が同じかを判定する。
 * 表示順は計算に使わないため、比べない。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#設定履歴と子パッケージのバージョン管理
 */
export function hasSameComposition(
  current: readonly PointPackageComponent[],
  next: readonly PointPackageComponent[],
): boolean {
  if (current.length !== next.length) return false;
  const weights = new Map(
    current.map((component) => [componentKeyOf(component), component.weight]),
  );
  return next.every((component) => weights.get(componentKeyOf(component)) === component.weight);
}

/**
 * 2つのパッケージの設定と全構成が、構成の表示順を含めて同じかを判定する。
 * 設定復元で、内容を変えない更新を書き込まずに`version`だけを照らすために使う。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#jsonエクスポート設定復元仕様
 */
export function hasSamePointPackageSettings(
  current: PointPackageSettings,
  next: PointPackageSettings,
): boolean {
  return (
    current.name === next.name &&
    current.description === next.description &&
    current.relatedUrl.length === next.relatedUrl.length &&
    current.relatedUrl.every((url, index) => url === next.relatedUrl[index]) &&
    current.status === next.status &&
    current.isPublic === next.isPublic &&
    current.components.length === next.components.length &&
    current.components.every((component, index) => {
      const other = next.components[index]!;
      return (
        componentKeyOf(component) === componentKeyOf(other) && component.weight === other.weight
      );
    })
  );
}

/**
 * 一覧の位置（0始まり）から、匿名名に使う英字を作る。
 * 0番目をA、25番目をZとし、その次はAA・AB…と続ける。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#パッケージのプロフィール画面
 * @see ./point-package.test.ts
 */
export function anonymousLabelOf(index: number): string {
  let label = "";
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / 26)) {
    label = String.fromCharCode(65 + ((rest - 1) % 26)) + label;
  }
  return label;
}

/**
 * 一覧の位置（0始まり）と種類から、「匿名Bの評価軸」などの匿名名を作る。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#パッケージのプロフィール画面
 */
export function anonymousNameOf(index: number, type: PointPackageComponentType): string {
  return `匿名${anonymousLabelOf(index)}の${type === "AXIS" ? "評価軸" : "パッケージ"}`;
}

/**
 * 評価軸・パッケージを匿名表示するか（閲覧者が管理できない非公開の対象か）を判定する。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#パッケージのプロフィール画面
 */
export function isAnonymized(target: { isPublic: boolean; manageable: boolean }): boolean {
  return !target.isPublic && !target.manageable;
}

// --------------------------------------------------

/**
 * 2つの非負の整数の最大公約数を求める。
 * 0との最大公約数は、もう一方の値とする。
 */
export function gcd(left: bigint, right: bigint): bigint {
  return right === 0n ? left : gcd(right, left % right);
}
