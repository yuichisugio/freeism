/**
 * 論文を、分野、年、種類が同じ組に分け、組の中で影響度を比べる。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「論文の影響度」
 * @see ./evaluate.test.ts
 */
import type { Graph } from "./graph.ts";

/** 分野、年、種類が同じ論文の組。 */
export type Group = {
  year: number;
  subfield: number;
  /** scoredTypesの中の位置。 */
  type: number;
  /** 論文の番号。影響度の高い順に並ぶ。 */
  members: Uint32Array;
  /** 影響度の平均。 */
  mean: number;
};

/**
 * 点を付ける論文を、年、分野、種類の順に、組ごとに返す。
 * 細分野の分からない論文は、比べる相手がないため、入れない。
 */
export function* groupsOf(
  { years, types, subfields }: Pick<Graph, "years" | "types" | "subfields">,
  typeCount: number,
  influence: (paper: number) => number,
): Generator<Group> {
  const keyOf = (paper: number) =>
    (years[paper]! * 2 ** 16 + subfields[paper]!) * typeCount + types[paper]!;
  const isScored = (paper: number) => types[paper]! < typeCount && subfields[paper]! > 0;

  const sizes = new Map<number, number>();
  for (let paper = 0; paper < years.length; paper++) {
    if (isScored(paper)) sizes.set(keyOf(paper), (sizes.get(keyOf(paper)) ?? 0) + 1);
  }
  const keys = [...sizes.keys()].sort((a, b) => a - b);
  const ends = new Map<number, number>();
  let total = 0;
  for (const key of keys) {
    ends.set(key, total);
    total += sizes.get(key)!;
  }
  const papers = new Uint32Array(total);
  for (let paper = 0; paper < years.length; paper++) {
    if (!isScored(paper)) continue;
    const key = keyOf(paper);
    const end = ends.get(key)!;
    papers[end] = paper;
    ends.set(key, end + 1);
  }

  for (const key of keys) {
    const end = ends.get(key)!;
    const members = papers.subarray(end - sizes.get(key)!, end);
    members.sort((a, b) => influence(b) - influence(a) || a - b);
    const pair = Math.floor(key / typeCount);
    yield {
      year: Math.floor(pair / 2 ** 16),
      subfield: pair % 2 ** 16,
      type: key % typeCount,
      members,
      mean: members.reduce((sum, paper) => sum + influence(paper), 0) / members.length,
    };
  }
}
