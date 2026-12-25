/**
 * 単位数を重みの比で分け、切り捨てた残りを最大剰余法で配る。
 * 各配分先へ`単位数 × 重み ÷ 重みの合計`の切り捨てを配り、残りの単位を剰余の大きい順に1単位ずつ足す。
 * 剰余は整数のまま比べ、同じ剰余は`compareTies`の昇順で先に配る。
 * 重みは0以上、合計は正とする。
 * 戻り値は、`shares`と同じ順の単位数とする。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#合算単位と端数
 * @see ./largest-remainder.test.ts
 */
export function allocateByLargestRemainder<T extends { weight: bigint }>(
  units: bigint,
  shares: readonly T[],
  compareTies: (left: T, right: T) => number,
): bigint[] {
  const totalWeight = shares.reduce((sum, { weight }) => sum + weight, 0n);
  const allocated = shares.map(({ weight }) => (units * weight) / totalWeight);
  const remainders = shares.map(({ weight }) => (units * weight) % totalWeight);
  const leftover = units - allocated.reduce((sum, value) => sum + value, 0n);
  if (leftover === 0n) return allocated;
  const order = shares
    .map((_, index) => index)
    .toSorted(
      (left, right) =>
        compareBigInts(remainders[right]!, remainders[left]!) ||
        compareTies(shares[left]!, shares[right]!),
    );
  for (const index of order.slice(0, Number(leftover))) {
    allocated[index]! += 1n;
  }
  return allocated;
}

// --------------------------------------------------

/**
 * 2つのBigIntを昇順で比べる。
 */
function compareBigInts(left: bigint, right: bigint): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
