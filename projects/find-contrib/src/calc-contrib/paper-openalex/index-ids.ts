/**
 * とびとびのIDに、0から始まる続き番号を付ける。
 * IDの範囲と同じ長さのビットの並びで持つため、数億件でもメモリに収まる。
 *
 * @see ./index-ids.test.ts
 */

/** IDの範囲と同じ長さの、ビットの並び。 */
export type Bits = Uint32Array;

/** ビットの並びを作る。 */
export const createBits = (maxId: number): Bits => new Uint32Array(Math.floor(maxId / 32) + 1);

/** IDが入る要素の位置を返す。下の32ビットと、その上の桁で受け取る。 */
const wordOf = (low: number, high: number) => high * 2 ** 27 + (low >>> 5);

/**
 * IDの印を付ける。
 * 範囲の外のIDは、無視される。
 */
export function mark(bits: Bits, low: number, high: number): void {
  bits[wordOf(low, high)]! |= 1 << (low & 31);
}

/** 1の数を返す。 */
function popcount(value: number): number {
  value -= (value >>> 1) & 0x55555555;
  value = (value & 0x33333333) + ((value >>> 2) & 0x33333333);
  return Math.imul((value + (value >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

/** 続き番号の付いたID。 */
export type IdIndex = {
  size: number;
  /** 32個のIDごとに、印のビットと、それより前の印の数を、交互に並べたもの。 */
  cells: Uint32Array;
};

/** 両方に印のあるIDに、小さい順に番号を付ける。 */
export function indexBoth(a: Bits, b: Bits): IdIndex {
  const cells = new Uint32Array(a.length * 2);
  let size = 0;
  for (let word = 0; word < a.length; word++) {
    const bits = a[word]! & b[word]!;
    cells[word * 2] = bits;
    cells[word * 2 + 1] = size;
    size += popcount(bits);
  }
  return { size, cells };
}

/** IDの番号を返す。印がなければ-1を返す。 */
export function numberOf({ cells }: IdIndex, low: number, high: number): number {
  const cell = wordOf(low, high) * 2;
  if (cell >= cells.length) return -1;
  const bits = cells[cell]!;
  const bit = 1 << (low & 31);
  return (bits & bit) === 0 ? -1 : cells[cell + 1]! + popcount(bits & (bit - 1));
}

/** 番号の順に、IDを並べて返す。 */
export function idsOf({ size, cells }: IdIndex): Float64Array {
  const ids = new Float64Array(size);
  let number = 0;
  for (let cell = 0; cell < cells.length; cell += 2) {
    for (let bits = cells[cell]!; bits !== 0; bits &= bits - 1) {
      ids[number++] = cell * 16 + 31 - Math.clz32(bits & -bits);
    }
  }
  return ids;
}
