/**
 * OpenAlexの引用から、論文の影響度と、著者ごとの合計を出す。
 *
 * @see ../../../docs/specification/v0.3/main.ja.md 「論文の影響度」
 * @see ./evaluate.test.ts
 */
import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip } from "node:zlib";

import type { Snapshot } from "../../infra/openalex/source.ts";
import { authorId } from "../../infra/openalex/works.ts";
import { type AuthorConfig, sumAuthors } from "./authors.ts";
import { buildGraph, type Graph, type GraphConfig } from "./graph.ts";
import { type Group, groupsOf } from "./groups.ts";
import { idsOf } from "./index-ids.ts";
import { pageRank } from "./page-rank.ts";

export type Config = GraphConfig & {
  damping: number;
  tolerance: number;
  authors: AuthorConfig;
};

/** result.jsonの内容。 */
export type PaperResult = {
  snapshot: string;
  files: number;
  /** 引用の網に入れた文献と、引用の件数。 */
  works: number;
  citations: number;
  papers: number;
  authors: number;
  sweeps: number;
  config: Config;
};

const PAPER_COLUMNS =
  "id,year,subfield,type,citations,pagerank,recent_citations,influence,times_mean,top_percent,peers\n";
/** 一度に書く行の数。 */
const CHUNK_ROWS = 2000;

// --------------------------------------------------
// 出力
// --------------------------------------------------

/** 有効数字5桁に丸める。 */
const round = (value: number) => Number(value.toPrecision(5));

/** 行を、gzipで圧縮したCSVに書く。 */
async function writeCsv(path: string, header: string, rows: Iterable<string>): Promise<void> {
  function* chunks() {
    let chunk = header;
    let count = 0;
    for (const row of rows) {
      chunk += row;
      if (++count % CHUNK_ROWS > 0) continue;
      yield chunk;
      chunk = "";
    }
    yield chunk;
  }
  await pipeline(Readable.from(chunks()), createGzip(), createWriteStream(path));
}

/** 続く要素のうち、同じ年のものを、年ごとにまとめて返す。 */
function* byYear(groups: Iterator<Group>): Generator<{ year: number; groups: Iterable<Group> }> {
  let next = groups.next();
  while (!next.done) {
    const { year } = next.value;
    yield {
      year,
      groups: (function* () {
        while (!next.done && next.value.year === year) {
          yield next.value;
          next = groups.next();
        }
      })(),
    };
  }
}

// --------------------------------------------------
// 論文
// --------------------------------------------------

/**
 * 論文の影響度を、年ごとのファイルに書く。
 * 論文の番号の順に、影響度が組の平均の何倍かを返す。
 */
async function writePapers(
  graph: Graph,
  ranks: Float64Array,
  scoredTypes: string[],
  output: string,
): Promise<{ timesMean: Float32Array; papers: number }> {
  const { citations, recentCitations } = graph;
  const ids = idsOf(graph.index);
  const timesMean = new Float32Array(graph.index.size);
  let papers = 0;
  // 足す順番だけで変わる末尾の桁で順位に差が付かないように、単精度に丸める。
  const influence = (paper: number) =>
    Math.fround(Math.sqrt(ranks[paper]! * recentCitations[paper]!));

  /** 組の論文を、影響度の高い順に、CSVの行にする。 */
  function* rows(groups: Iterable<Group>) {
    for (const { year, subfield, type, members, mean } of groups) {
      papers += members.length;
      let rank = 0;
      let previous = Infinity;
      for (const [position, paper] of members.entries()) {
        const value = influence(paper);
        // 影響度が同じ論文は、同じ順位にする。
        if (value < previous) rank = position + 1;
        previous = value;
        const times = mean > 0 ? value / mean : 0;
        timesMean[paper] = times;
        const topPercent = round((rank / members.length) * 100);
        yield `W${ids[paper]},${year},${subfield},${scoredTypes[type]},${citations[paper]},${round(ranks[paper]!)},${round(recentCitations[paper]!)},${round(value)},${round(times)},${topPercent},${members.length}\n`;
      }
    }
  }

  for (const { year, groups } of byYear(groupsOf(graph, scoredTypes.length, influence))) {
    await writeCsv(join(output, "papers", `${year}.csv.gz`), PAPER_COLUMNS, rows(groups));
  }
  return { timesMean, papers };
}

// --------------------------------------------------
// 全体
// --------------------------------------------------

/** 終わった処理を、かかった時間と一緒に表示する関数を作る。 */
function createLog() {
  const started = performance.now();
  return (message: string) =>
    console.log(`[${((performance.now() - started) / 60_000).toFixed(1)}分] ${message}`);
}

/** 論文と著者の点を、outputのフォルダに書く。 */
export async function evaluatePapers(
  snapshot: Snapshot,
  config: Config,
  output: string,
): Promise<PaperResult> {
  const log = createLog();
  await mkdir(join(output, "papers"), { recursive: true });

  const graph = buildGraph(snapshot, config, join(output, "citations.bin"));
  const { index, lastYear, subfields, citationCount } = graph;
  log(`引用の網を作りました。文献${index.size}件、引用${citationCount}件`);

  const { scores, sweeps } = pageRank(graph, config);
  graph.close();
  log(`PageRankを求めました（${sweeps}周）`);

  const { timesMean, papers } = await writePapers(graph, scores, config.scoredTypes, output);
  log(`論文${papers}件の影響度を書きました`);

  const { points, papers: paperCounts } = sumAuthors(
    snapshot.works(),
    { index, lastYear, subfields },
    timesMean,
    config,
    config.authors,
  );
  const authors = new Uint32Array(points.reduce((count, point) => count + (point > 0 ? 1 : 0), 0));
  let count = 0;
  for (let author = 0; author < points.length; author++) {
    if (points[author]! > 0) authors[count++] = author;
  }
  authors.sort((a, b) => points[b]! - points[a]! || a - b);
  function* rows() {
    for (const author of authors) {
      yield `${authorId(author)},${round(points[author]!)},${paperCounts[author]}\n`;
    }
  }
  await writeCsv(join(output, "authors.csv.gz"), "id,points,papers\n", rows());
  log(`著者${authors.length}人の点を書きました`);

  const result: PaperResult = {
    snapshot: snapshot.date,
    files: snapshot.files,
    works: index.size,
    citations: citationCount,
    papers,
    authors: authors.length,
    sweeps,
    config,
  };
  await writeFile(join(output, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}
