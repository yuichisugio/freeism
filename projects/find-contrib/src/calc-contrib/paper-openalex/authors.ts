/**
 * 論文の影響度を著者に分けて、著者ごとに足す。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「論文の影響度」
 * @see ./evaluate.test.ts
 */
import type { Works } from "../../infra/openalex/works.ts";
import { citingWorks, type Graph, type GraphConfig } from "./graph.ts";
import { numberOf } from "./index-ids.ts";

export type AuthorConfig = {
  /** 著者の点に入れる論文の、出版からの年数。 */
  minAge: number;
  /** 著者を名前の順に並べる習慣のある分野。 */
  alphabeticalFields: number[];
};

/** 著者の点。配列は、著者の番号の順に並ぶ。 */
export type AuthorTotals = { points: Float64Array; papers: Uint32Array };

/** lengthが足りなければ、2倍の長さにして写す。 */
function grow<T extends Float64Array | Uint32Array>(values: T, length: number): T {
  if (length <= values.length) return values;
  const larger = new (values.constructor as new (length: number) => T)(
    Math.max(length, values.length * 2),
  );
  larger.set(values as never);
  return larger;
}

/** 1/1 + 1/2 + … + 1/count を返す関数を作る。 */
function createHarmonic() {
  const sums = [0];
  return (count: number) => {
    while (sums.length <= count) sums.push(sums.at(-1)! + 1 / sums.length);
    return sums[count]!;
  };
}

/**
 * 論文の点を、著者に分けて足す。
 * k番目の著者に 1/k の割合で分け、1本の合計が論文の点と同じになるようにする。
 * 名前の順に並べる分野では、等しく分ける。
 */
export function sumAuthors(
  shards: Iterable<Works>,
  graph: Pick<Graph, "index" | "lastYear" | "subfields">,
  /** 論文の番号の順に並べた点。0の論文は、件数にも入れない。 */
  paperPoints: Float32Array,
  config: GraphConfig,
  { minAge, alphabeticalFields }: AuthorConfig,
): AuthorTotals {
  const harmonic = createHarmonic();
  let points = new Float64Array(0);
  let papers = new Uint32Array(0);

  for (const works of shards) {
    const { ids, authors } = works;
    const length = authors.reduce((max, author) => Math.max(max, author), 0) + 1;
    points = grow(points, length);
    papers = grow(papers, length);

    for (const { i, author, authorEnd } of citingWorks(works, config, graph.lastYear - minAge)) {
      const paper = numberOf(graph.index, ids.low[i]!, ids.high[i]!);
      const paperPoint = paper < 0 ? 0 : paperPoints[paper]!;
      if (paperPoint === 0) continue;
      const count = authorEnd - author;
      const isEqual = alphabeticalFields.includes(Math.floor(graph.subfields[paper]! / 100));
      for (let j = author; j < authorEnd; j++) {
        // 番号の分からない著者の分は、だれにも足さない。
        if (authors[j] === 0) continue;
        const share = isEqual ? 1 / count : 1 / (j - author + 1) / harmonic(count);
        points[authors[j]!]! += paperPoint * share;
        // 同じ人が2回載っている論文は、1件と数える。
        if (authors.indexOf(authors[j]!, author) === j) papers[authors[j]!]!++;
      }
    }
  }
  return { points, papers };
}
