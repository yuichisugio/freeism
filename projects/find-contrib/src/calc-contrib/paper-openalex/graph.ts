/**
 * 文献の引用の網を作る。
 * 引用は数十億件あってメモリに入らないため、引用元の年ごとの塊に分けて、ファイルに置く。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「論文の影響度」
 * @see ./evaluate.test.ts
 */
import { closeSync, openSync, readSync, rmSync, writeSync } from "node:fs";

import type { Snapshot } from "../../infra/openalex/source.ts";
import type { Works } from "../../infra/openalex/works.ts";
import { createBits, type IdIndex, indexBoth, mark, numberOf } from "./index-ids.ts";

/** 引用の網に入れる文献の条件と、点を付ける文献の種類。 */
export type GraphConfig = {
  firstYear: number;
  yearlyDecay: number;
  citingTypes: string[];
  scoredTypes: string[];
};

/** 引用の塊。1件の引用元を「番号、引用先の数、引用先の番号…」で並べ、途中で切らない。 */
type Block = { year: number; position: number; length: number };

/** 引用の網。配列は、文献の番号の順に並ぶ。 */
export type Graph = {
  index: IdIndex;
  /** 新しさを測る年。スナップショットの年とする。 */
  lastYear: number;
  years: Uint16Array;
  /** scoredTypesの中の位置。点を付けない種類は、その長さ。 */
  types: Uint8Array;
  subfields: Uint16Array;
  /** 引用された件数。 */
  citations: Uint32Array;
  /** 引用元が古いほど軽く数えた、引用の件数。 */
  recentCitations: Float64Array;
  /** 参考文献の件数。網に入った文献への引用だけを数える。 */
  citationCount: number;
  /** 引用の塊を、引用元の新しい順に渡す。渡した配列は、次の塊で使い回す。 */
  eachBlock: (read: (block: Uint32Array) => void) => void;
  /** 引用のファイルを閉じて、消す。 */
  close: () => void;
};

/** 1つの塊に入れる数。4バイトの数で、1MB分。 */
const BLOCK_LENGTH = 2 ** 18;

/** 網に入れる文献の位置を、ファイルの順に返す。 */
export function* citingWorks(works: Works, config: GraphConfig, lastYear: number) {
  const isCiting = works.typeNames.map((name) => config.citingTypes.includes(name));
  let reference = 0;
  let author = 0;
  for (let i = 0; i < works.years.length; i++) {
    const referenceEnd = reference + works.referenceCounts[i]!;
    const authorEnd = author + works.authorCounts[i]!;
    const year = works.years[i]!;
    if (isCiting[works.types[i]!] && year >= config.firstYear && year <= lastYear) {
      yield { i, year, reference, referenceEnd, author, authorEnd };
    }
    reference = referenceEnd;
    author = authorEnd;
  }
}

/** 参考文献があるか、引用された文献に、番号を付ける。 */
function indexWorks(snapshot: Snapshot, config: GraphConfig, lastYear: number): IdIndex {
  const exists = createBits(snapshot.maxId);
  const linked = createBits(snapshot.maxId);
  for (const works of snapshot.works()) {
    const { ids, references } = works;
    for (const { i, reference, referenceEnd } of citingWorks(works, config, lastYear)) {
      mark(exists, ids.low[i]!, ids.high[i]!);
      if (referenceEnd > reference) mark(linked, ids.low[i]!, ids.high[i]!);
      for (let j = reference; j < referenceEnd; j++) {
        mark(linked, references.low[j]!, references.high[j]!);
      }
    }
  }
  return indexBoth(exists, linked);
}

/**
 * 引用の網を作る。
 * 引用の塊は、pathのファイルに置く。
 */
export function buildGraph(snapshot: Snapshot, config: GraphConfig, path: string): Graph {
  const lastYear = Number(snapshot.date.slice(0, 4));
  const index = indexWorks(snapshot, config, lastYear);
  const { size } = index;
  const years = new Uint16Array(size);
  const types = new Uint8Array(size);
  const subfields = new Uint16Array(size);
  const citations = new Uint32Array(size);
  const recentCitations = new Float64Array(size);
  let citationCount = 0;

  // --------------------------------------------------
  // 塊を書く
  // --------------------------------------------------

  const file = openSync(path, "w+");
  // 先に消しても、開いている間は使える。途中で止まっても、数GBのファイルを残さないため。
  rmSync(path);
  const blocks: Block[] = [];
  let position = 0;
  const open = new Map<number, { data: Uint32Array; length: number }>();

  /** 年の塊をファイルに書いて、空にする。 */
  const flush = (year: number, block: { data: Uint32Array; length: number }) => {
    writeSync(file, new Uint8Array(block.data.buffer, 0, block.length * 4), 0, undefined, position);
    blocks.push({ year, position, length: block.length });
    position += block.length * 4;
    block.length = 0;
  };
  /** 年の塊のうち、needed個が入るものを返す。 */
  const blockFor = (year: number, needed: number) => {
    let block = open.get(year);
    if (block && block.length + needed > block.data.length) flush(year, block);
    if (!block || needed > block.data.length) {
      block = { data: new Uint32Array(Math.max(BLOCK_LENGTH, needed)), length: 0 };
      open.set(year, block);
    }
    return block;
  };

  for (const works of snapshot.works()) {
    const { ids, references } = works;
    const typeOf = works.typeNames.map((name) => {
      const type = config.scoredTypes.indexOf(name);
      return type < 0 ? config.scoredTypes.length : type;
    });
    for (const { i, year, reference, referenceEnd } of citingWorks(works, config, lastYear)) {
      const source = numberOf(index, ids.low[i]!, ids.high[i]!);
      if (source < 0) continue;
      years[source] = year;
      types[source] = typeOf[works.types[i]!]!;
      subfields[source] = works.subfields[i]!;

      const weight = config.yearlyDecay ** (lastYear - year);
      const block = blockFor(year, referenceEnd - reference + 2);
      const { data, length: start } = block;
      let end = start + 2;
      for (let j = reference; j < referenceEnd; j++) {
        const cited = numberOf(index, references.low[j]!, references.high[j]!);
        // 自分自身を参考文献に挙げた登録は、数えない。
        if (cited < 0 || cited === source) continue;
        data[end++] = cited;
        citations[cited]!++;
        recentCitations[cited]! += weight;
      }
      const count = end - start - 2;
      if (count === 0) continue;
      data[start] = source;
      data[start + 1] = count;
      block.length = end;
      citationCount += count;
    }
  }
  for (const [year, block] of open) if (block.length > 0) flush(year, block);

  blocks.sort((a, b) => b.year - a.year || a.position - b.position);
  const buffer = new Uint32Array(blocks.reduce((max, { length }) => Math.max(max, length), 0));
  return {
    index,
    lastYear,
    years,
    types,
    subfields,
    citations,
    recentCitations,
    citationCount,
    eachBlock: (read) => {
      for (const block of blocks) {
        const data = buffer.subarray(0, block.length);
        const bytes = new Uint8Array(buffer.buffer, 0, block.length * 4);
        readSync(file, bytes, { position: block.position });
        read(data);
      }
    },
    close: () => closeSync(file),
  };
}
