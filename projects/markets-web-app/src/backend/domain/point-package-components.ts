import BigNumber from "bignumber.js";

import { AMOUNT_UNIT } from "../../shared/utils/amount.ts";

/**
 * オークションに保存する計算条件を構成する、評価軸1件分の割合と表示名。
 * 配列の順を表示順とする。
 */
export interface PointPackageComponent {
  evaluationCriterionId: string;
  /** パッケージを展開した後の割合。 */
  weight: number;
  /** 取得時の最小単位。 */
  minimumUnit: string;
  /** 取得時の即決の許可。 */
  buyNowEnabled: boolean;
  /** 公開表示名。非公開の評価軸では`null`とする。 */
  publicName: string | null;
}

interface WeightedCriterion {
  evaluationCriterionId: string;
  weight: number;
}

/**
 * 出品者が重みを付けて指定した、パッケージか評価軸。
 * 評価軸を直接指定した場合は、その評価軸だけを`components`に入れる。
 */
export interface PointsItemSelection<T extends WeightedCriterion> {
  weight: number;
  components: readonly T[];
}

/** 二つの整数の最大公約数を求める。 */
function gcd(a: bigint, b: bigint): bigint {
  return b === 0n ? a : gcd(b, a % b);
}

/** 二つの整数の最小公倍数を求める。 */
function lcm(a: bigint, b: bigint): bigint {
  return (a / gcd(a, b)) * b;
}

/** 重みの合計を求める。 */
function sumWeights(components: readonly { weight: number }[]): bigint {
  return components.reduce((total, { weight }) => total + BigInt(weight), 0n);
}

/**
 * 指定したパッケージと評価軸を、最も簡単な整数の比の評価軸ごとの割合へ展開する。
 * 並びは、最初に現れた順とする。
 * 重みの合計が安全整数を超える場合は`null`を返す。
 */
export function expandToComponents<T extends WeightedCriterion>(
  selections: readonly PointsItemSelection<T>[],
): T[] | null {
  // 分数のまま足すために、全パッケージの重みの合計の最小公倍数で通分する。
  const denominator = selections.map(({ components }) => sumWeights(components)).reduce(lcm, 1n);
  const expanded = new Map<string, { component: T; share: bigint }>();
  for (const { weight, components } of selections) {
    const scale = (BigInt(weight) * denominator) / sumWeights(components);
    for (const component of components) {
      const entry = expanded.get(component.evaluationCriterionId) ?? { component, share: 0n };
      entry.share += scale * BigInt(component.weight);
      expanded.set(component.evaluationCriterionId, entry);
    }
  }

  const entries = [...expanded.values()];
  const divisor = entries.map(({ share }) => share).reduce(gcd, 0n);
  const totalWeight = entries.reduce((total, { share }) => total + share, 0n) / divisor;
  if (totalWeight > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return entries.map(({ component, share }) => ({
    ...component,
    weight: Number(share / divisor),
  }));
}

/**
 * 商品1個の価格を割合どおりに分けたとき、各軸の必要額がその軸の最小単位の倍数になる、最小の価格刻みを求める。
 *
 * @see ../../../docs/specification/v0.2.1/details/all.ja.md 価格刻み
 */
export function calculatePackageTick(
  components: readonly { weight: number; minimumUnit: string }[],
): BigNumber {
  const totalWeight = sumWeights(components);
  const amountUnitCount = components
    .map(({ weight, minimumUnit }) => {
      const unitCount = BigInt(new BigNumber(minimumUnit).div(AMOUNT_UNIT).toFixed());
      const scaledUnitCount = unitCount * totalWeight;
      return scaledUnitCount / gcd(scaledUnitCount, BigInt(weight));
    })
    .reduce(lcm);
  return new BigNumber(amountUnitCount).times(AMOUNT_UNIT);
}

/** 全構成軸が即決を許可し、即決価格を設定できるかを判定する。 */
export function isBuyNowAllowed(components: readonly { buyNowEnabled: boolean }[]): boolean {
  return components.every(({ buyNowEnabled }) => buyNowEnabled);
}
