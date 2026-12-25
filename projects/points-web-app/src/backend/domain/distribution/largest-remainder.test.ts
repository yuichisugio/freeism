import { describe, expect, it } from "vite-plus/test";

import { allocateByLargestRemainder } from "./largest-remainder";

/**
 * 名前と重みを持つ、配分先の例。
 */
interface Share {
  name: string;
  weight: bigint;
}

/**
 * 名前の昇順で同順位を決める。
 */
const byName = (left: Share, right: Share) =>
  left.name < right.name ? -1 : left.name > right.name ? 1 : 0;

/**
 * 最大剰余法による単位数の配分を確かめる。
 * @see ../../../../docs/specification/v0.2.1/details/all.ja.md#合算単位と端数
 */
describe("最大剰余法", () => {
  it("割り切れる単位数は、重みの比で配る", () => {
    const shares = [
      { name: "B", weight: 60n },
      { name: "C", weight: 40n },
    ];

    expect(allocateByLargestRemainder(30n, shares, byName)).toEqual([18n, 12n]);
  });

  it("切り捨てた残りを、剰余の大きい順に1単位ずつ配る", () => {
    const shares = [
      { name: "A", weight: 1n },
      { name: "B", weight: 2n },
    ];

    expect(allocateByLargestRemainder(1n, shares, byName)).toEqual([0n, 1n]);
  });

  it("同じ剰余は、渡した順ではなく比較関数の順で配る", () => {
    const shares = [
      { name: "C", weight: 1n },
      { name: "A", weight: 1n },
      { name: "B", weight: 1n },
    ];

    expect(allocateByLargestRemainder(4n, shares, byName)).toEqual([1n, 2n, 1n]);
  });

  it("重み0の配分先には配らない", () => {
    const shares = [
      { name: "A", weight: 0n },
      { name: "B", weight: 3n },
      { name: "C", weight: 1n },
    ];

    expect(allocateByLargestRemainder(3n, shares, byName)).toEqual([0n, 2n, 1n]);
  });

  it("Numberの精度を超える単位数も、整数のまま配る", () => {
    const shares = [
      { name: "A", weight: 1n },
      { name: "B", weight: 1n },
      { name: "C", weight: 1n },
    ];
    const quotient = BigInt("3".repeat(30));

    expect(allocateByLargestRemainder(10n ** 30n, shares, byName)).toEqual([
      quotient + 1n,
      quotient,
      quotient,
    ]);
  });
});
