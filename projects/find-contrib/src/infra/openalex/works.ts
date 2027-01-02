/**
 * 文献と引用を、1ファイル分ずつ、列ごとの配列で持つ。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「OpenAlex」
 * @see ./crawl.test.ts
 */
import { deserialize, serialize } from "node:v8";
import { zstdCompressSync, zstdDecompressSync } from "node:zlib";

/** 32ビットに収まらないIDを、下の32ビットと、その上の桁に分けたもの。 */
export type Ids = { low: Uint32Array; high: Uint8Array };

/** 文献の1ファイル分。同じ位置の値が、1件の文献を表す。 */
export type Works = {
  ids: Ids;
  years: Uint16Array;
  /** typesが指す、種類の名前。 */
  typeNames: string[];
  types: Uint8Array;
  /** 細分野の番号。分からなければ0。 */
  subfields: Uint16Array;
  referenceCounts: Uint32Array;
  /** 参考文献のID。文献の順に、referenceCountsの数ずつ並ぶ。 */
  references: Ids;
  authorCounts: Uint32Array;
  /** 著者の番号。文献の順に、authorCountsの数ずつ、著者の順に並ぶ。分からなければ0。 */
  authors: Uint32Array;
};

/** 上の桁の1が表す大きさ。 */
export const HIGH = 2 ** 32;
/** OpenAlexの著者のIDは、50億から始まる。引いて、32ビットに収める。 */
const AUTHOR_BASE = 5_000_000_000;

/** IDの並びを、2つの配列に分ける。 */
export function packIds(ids: readonly number[]): Ids {
  const low = new Uint32Array(ids.length);
  const high = new Uint8Array(ids.length);
  for (let i = 0; i < ids.length; i++) {
    low[i] = ids[i]!;
    high[i] = ids[i]! / HIGH;
  }
  return { low, high };
}

/**
 * 著者のIDを、著者の番号にする。
 * IDがないか、著者のIDの範囲に入らなければ、0を返す。
 */
export function authorNumber(id: number | undefined): number {
  const number = (id ?? 0) - AUTHOR_BASE;
  return number > 0 && number < HIGH ? number : 0;
}

/** 著者の番号を、OpenAlexの著者のID（A5000000001など）に戻す。 */
export const authorId = (number: number): string => `A${number + AUTHOR_BASE}`;

/** ファイルに書く形にする。 */
export const encodeWorks = (works: Works): Buffer => zstdCompressSync(serialize(works));

/** ファイルに書いた形から戻す。 */
export const decodeWorks = (bytes: Buffer): Works =>
  deserialize(zstdDecompressSync(bytes)) as Works;
