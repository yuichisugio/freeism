/**
 * 引用の網から、文献のPageRankを求める。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「論文の影響度」
 * @see ./evaluate.test.ts
 */
import type { Graph } from "./graph.ts";

/**
 * 文献の番号の順に、PageRankを返す。
 * 値は (1 − damping) + damping × Σ(引用元のPageRank ÷ 引用元の参考文献の数) で、引用されなければ 1 − damping になる。
 *
 * 新しい引用元から順に、まだ渡していない分を引用先へ渡す。
 * 引用はほとんどが古い文献へ向かうため、1周でほぼ決まる。
 * 同じ年の中や新しい文献への引用で残った分は、渡した量の平均がtoleranceを下回るまで、繰り返して渡す。
 */
export function pageRank(
  graph: Pick<Graph, "index" | "eachBlock">,
  { damping, tolerance }: { damping: number; tolerance: number },
): { scores: Float64Array; sweeps: number } {
  const { size } = graph.index;
  const scores = new Float64Array(size);
  /** 受け取って、まだ引用先へ渡していない分。 */
  const waiting = new Float64Array(size).fill(1 - damping);

  let sweeps = 0;
  let passed: number;
  do {
    passed = 0;
    sweeps++;
    graph.eachBlock((block) => {
      for (let i = 0; i < block.length;) {
        const source = block[i]!;
        const count = block[i + 1]!;
        const end = i + 2 + count;
        const amount = waiting[source]!;
        if (amount > 0) {
          waiting[source] = 0;
          scores[source]! += amount;
          passed += amount;
          const share = (damping * amount) / count;
          for (let j = i + 2; j < end; j++) waiting[block[j]!]! += share;
        }
        i = end;
      }
    });
  } while (passed > tolerance * size);

  // 参考文献のない文献は渡す先がないため、受け取った分がそのまま残っている。
  for (let i = 0; i < size; i++) scores[i]! += waiting[i]!;
  return { scores, sweeps };
}
