/** @see ./evaluate.ts */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { type TestWork, works } from "../../infra/openalex/testing.ts";
import config from "./config.json" with { type: "json" };
import { evaluatePapers } from "./evaluate.ts";

const directory = mkdtempSync(join(tmpdir(), "find-contrib-papers-"));
beforeAll(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(() => {
  rmSync(directory, { recursive: true });
  vi.restoreAllMocks();
});

/** CSVを、列の名前を付けた行にする。 */
function readCsv(path: string): Record<string, string>[] {
  const [header, ...rows] = gunzipSync(readFileSync(path)).toString().trimEnd().split("\n");
  const columns = header!.split(",");
  return rows.map((row) =>
    Object.fromEntries(row.split(",").map((value, i) => [columns[i], value])),
  );
}

/** filesの文献を評価し、出したファイルを読む。 */
async function evaluate(name: string, files: TestWork[][]) {
  const output = join(directory, name);
  const shards = files.map(works);
  const maxId = Math.max(...files.flat().map(({ id }) => id));
  const result = await evaluatePapers(
    { date: "2026-10-14", files: files.length, maxId, works: () => shards },
    config,
    output,
  );
  const papers = readdirSync(join(output, "papers")).flatMap((file) =>
    readCsv(join(output, "papers", file)),
  );
  return {
    result,
    files: readdirSync(output).sort(),
    papers: new Map(papers.map((paper) => [Number(paper.id!.slice(1)), paper])),
    authors: readCsv(join(output, "authors.csv.gz")),
  };
}

/**
 * 1と2は、同じ年、分野、種類の論文。
 * 1は、引用されている3から、2は、引用されていない4から引用される。
 */
const LIST: TestWork[] = [
  { id: 1, year: 2000, authors: [7, 8] },
  { id: 2, year: 2000, authors: [7, 7] },
  { id: 3, year: 2026, references: [1] },
  { id: 4, year: 2026, references: [2, 2 ** 32 + 9] },
  { id: 5, year: 2025, references: [3], type: "book" },
  { id: 2 ** 32 + 9, year: 2001, subfield: 2003, authors: [8, 0, 9] },
];

describe("evaluatePapers", () => {
  let outcome: Awaited<ReturnType<typeof evaluate>>;
  beforeAll(async () => {
    outcome = await evaluate("small", [LIST.slice(0, 3), LIST.slice(3)]);
  });
  const value = (id: number, column: string) => Number(outcome.papers.get(id)![column]);

  it("引用元のPageRankを、参考文献の数で分けて渡す", () => {
    expect(value(4, "pagerank")).toBe(0.15);
    expect(value(3, "pagerank")).toBeCloseTo(0.15 + 0.85 * 0.15);
    expect(value(1, "pagerank")).toBeCloseTo(0.15 + 0.85 * (0.15 + 0.85 * 0.15), 4);
    expect(value(2, "pagerank")).toBeCloseTo(0.15 + (0.85 * 0.15) / 2, 4);
  });

  it("引用は、引用元が1年古いごとに0.7722倍で数える", () => {
    expect(value(1, "recent_citations")).toBe(1);
    expect(value(3, "recent_citations")).toBe(0.7722);
    expect(value(3, "citations")).toBe(1);
  });

  it("影響度はPageRankと新しさを付けた引用の積の平方根で、引用されなければ0になる", () => {
    expect(value(1, "influence")).toBeCloseTo(Math.sqrt(value(1, "pagerank")), 4);
    expect(value(4, "influence")).toBe(0);
  });

  it("分野、年、種類が同じ論文の中で、平均の何倍かと上位何%かを出す", () => {
    const mean = (value(1, "influence") + value(2, "influence")) / 2;
    expect(value(1, "times_mean")).toBeCloseTo(value(1, "influence") / mean, 3);
    expect([value(1, "top_percent"), value(2, "top_percent")]).toEqual([50, 100]);
    expect(value(1, "peers")).toBe(2);
    expect(value(2 ** 32 + 9, "peers")).toBe(1);
  });

  it("本は引用元として数えるが、点は付けない", () => {
    expect(outcome.papers.has(5)).toBe(false);
    expect(outcome.result).toMatchObject({ works: 6, citations: 4, papers: 5, authors: 3 });
  });

  it("論文の点を著者の順に分け、経済と数学では等しく分ける", () => {
    const first = value(1, "times_mean");
    const second = value(2, "times_mean");
    const points = new Map(outcome.authors.map(({ id, points }) => [id, Number(points)]));
    expect(points.get("A5000000007")).toBeCloseTo((first * 2) / 3 + second, 3);
    expect(points.get("A5000000008")).toBeCloseTo(first / 3 + 1 / 3, 3);
    expect(points.get("A5000000009")).toBeCloseTo(1 / 3, 3);
    expect(outcome.authors.map(({ papers }) => papers)).toEqual(["2", "2", "1"]);
  });

  it("引用の作業用のファイルを残さない", () => {
    expect(outcome.files).toEqual(["authors.csv.gz", "papers", "result.json"]);
  });

  it("出版から3年たっていない論文は、著者の点に入れない", async () => {
    const { papers, authors } = await evaluate("new", [
      [
        { id: 1, year: 2024, authors: [1] },
        { id: 2, year: 2026, references: [1] },
        { id: 3, year: 2023, authors: [2] },
        { id: 4, year: 2026, references: [3] },
      ],
    ]);
    expect(Number(papers.get(1)!.times_mean)).toBe(1);
    expect(authors.map(({ id }) => id)).toEqual(["A5000000002"]);
  });

  it("1つの年の引用が、一度に書く量を超えても、すべて数える", async () => {
    const citing = Array.from({ length: 100_000 }, (_, i) => ({
      id: i + 10,
      year: 2026,
      references: [1, 2],
    }));
    const { papers, result } = await evaluate("large", [
      [{ id: 1, year: 2000 }, { id: 2, year: 2000 }, ...citing],
    ]);
    expect(papers.get(1)!.citations).toBe("100000");
    expect(Number(papers.get(2)!.pagerank)).toBeCloseTo(0.15 + 0.85 * 0.15 * 50_000, 0);
    expect(result.citations).toBe(200_000);
  });

  it("引用が輪になっていても、定義の式を満たす", async () => {
    const { papers } = await evaluate("loop", [
      [
        { id: 1, year: 2020, references: [2, 1] },
        { id: 2, year: 2020, references: [3] },
        { id: 3, year: 2021, references: [1, 2] },
      ],
    ]);
    const rank = (id: number) => Number(papers.get(id)!.pagerank);
    expect(rank(1)).toBeCloseTo(0.15 + (0.85 * rank(3)) / 2, 4);
    expect(rank(2)).toBeCloseTo(0.15 + 0.85 * (rank(1) + rank(3) / 2), 4);
    expect(rank(3)).toBeCloseTo(0.15 + 0.85 * rank(2), 4);
    // 自分自身への引用は数えない。
    expect(papers.get(1)!.citations).toBe("1");
  });
});
