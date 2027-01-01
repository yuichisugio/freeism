/** @see ./output.ts */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { type Contribution, readContributions } from "./contribution.ts";
import { writeResults } from "./output.ts";
import { accountPerson } from "./ranking.ts";
import { contribution } from "./testing.ts";

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "find-contrib-"));
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true });
});

/** 決まった日時で、結果を書く。 */
const write = (contributions: Iterable<Contribution>, milliseconds = 45) =>
  writeResults(directory, contributions, {
    folder: "article-zenn",
    kinds: ["article"],
    personOf: accountPerson,
    period: "2026-11",
    now: new Date(2026, 11, 31, 9, 8, 7, milliseconds),
  });

describe("writeResults", () => {
  it("result.jsonl、ranking.csv、points-1.csvを書く", async () => {
    const written = await write([contribution()]);

    expect(written).toBe(join(directory, "2026-12-31-09:08:07.045"));
    expect(readdirSync(written).sort()).toEqual(["points-1.csv", "ranking.csv", "result.jsonl"]);
    expect(readFileSync(join(written, "result.jsonl"), "utf8")).toBe(
      '{"kind":"article","service":"zenn","target":null,"user":"alice_z","userId":null,"userUrl":"https://zenn.dev/alice_z","github":"alice","url":"https://zenn.dev/alice_z/articles/0123456789abcd","date":"2026-11-03T01:23:45Z","count":10,"max":100,"degree":0.5,"points":50}\n',
    );
    expect(readFileSync(join(written, "ranking.csv"), "utf8")).toContain("1,alice_z,50.0,50.0,1,");
    expect(console.log).toHaveBeenCalledWith(`件数: 1、人数: 1、期間: 2026-11\n出力: ${written}`);
  });

  it("0件なら、見出しだけのranking.csvを書き、PointsのCSVは書かない", async () => {
    const written = await write([]);

    expect(readdirSync(written).sort()).toEqual(["ranking.csv", "result.jsonl"]);
    expect(readFileSync(join(written, "ranking.csv"), "utf8")).toBe(
      "rank,name,points,article_points,article_count,url\n",
    );
  });

  it("同じ秒に続けて評価しても、前の結果のファイルを混ぜない", async () => {
    await write([contribution()]);
    const written = await write([], 145);

    expect(readdirSync(written).sort()).toEqual(["ranking.csv", "result.jsonl"]);
  });

  it("配列にしなくても、読むたびに最初から1件ずつ返すものなら、すべてのファイルを書く", async () => {
    const contributions = {
      *[Symbol.iterator]() {
        yield contribution();
        yield contribution({ user: "bob", points: 30 });
      },
    };
    const written = await write(contributions);

    expect(readFileSync(join(written, "result.jsonl"), "utf8").split("\n")).toHaveLength(3);
    expect(readFileSync(join(written, "ranking.csv"), "utf8")).toContain("2,bob,30.0,30.0,1,");
    expect(readFileSync(join(written, "points-1.csv"), "utf8").split("\n")).toHaveLength(4);
    expect(console.log).toHaveBeenCalledWith(`件数: 2、人数: 2、期間: 2026-11\n出力: ${written}`);
  });

  it("result.jsonlを読み戻すと、同じ内容になる", async () => {
    // U+2028は、行の区切りとして読まれることがある。
    const contributions = [contribution({ user: "a\u2028b\u2029c\nd" }), contribution()];
    const written = await write(contributions);

    const read: Contribution[] = [];
    for await (const line of readContributions(join(written, "result.jsonl"))) read.push(line);
    expect(read).toEqual(contributions);
  });
});
